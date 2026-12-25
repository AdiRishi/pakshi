import { defineEmailProvider, type OutgoingEmail } from "@pakshi/module";
import { expect, it } from "vitest";

import { openSite } from "../site.ts";

it("sends an email with a name of its own once, also when ten calls ask together", async () => {
  const site = await openSite();
  const reminder = { to: "asha@home.example", once: "reminder:asha" };
  const answers = await Promise.all(Array.from({ length: 10 }, () => site.send(reminder)));
  expect(answers).toEqual(Array.from({ length: 10 }, () => ({ ok: null })));
  await site.send({ ...reminder, subject: "Another text" }, { run: "a later job" });
  expect(await site.emails()).toHaveLength(1);
  // An extension doesn't know which names the site uses.
  await site.send(reminder, { extension: "seats" });
  expect(await site.emails()).toHaveLength(2);
});

it("doesn't repeat the emails of a job that runs again", async () => {
  const site = await openSite();
  const job = async (run: string) => {
    await site.send({ to: "asha@home.example", text: "Your seat is 4." }, { run });
    await site.send({ to: "asha@home.example", text: "Your seat is 5." }, { run });
  };
  await job("payment 1");
  await job("payment 1");
  expect((await site.emails()).map(({ text }) => text.split("\n")[0])).toEqual([
    "Your seat is 4.",
    "Your seat is 5.",
  ]);
  await job("payment 2");
  expect(await site.emails()).toHaveLength(4);
});

it("sends an email once when the queue brings it twice", async () => {
  const site = await openSite();
  await site.send({ to: "asha@home.example" });
  site.queue.push(...site.queue);
  expect(await site.emails()).toHaveLength(1);
});

it("gives up on an address that is refused, and waits when Cloudflare is busy", async () => {
  let code: string | undefined;
  const sent: string[] = [];
  const site = await openSite({
    binding: {
      send: async (email: EmailMessage | EmailMessageBuilder) => {
        if (code) throw Object.assign(new Error("asha@home.example"), { code });
        sent.push(JSON.stringify(email));
        return { messageId: "1" };
      },
    },
  });
  await site.send({ to: "asha@home.example", replyTo: "office@school.example" });
  const [message] = site.queue;
  code = "E_RATE_LIMIT_EXCEEDED";
  expect(await site.deliver(message!)).toBe(false);
  code = "E_RECIPIENT_SUPPRESSED";
  expect(await site.deliver(message!, 2)).toBe(true);
  expect(sent).toEqual([]);
  // A colleague has cleared the address and tries the job again.
  code = undefined;
  expect(await site.deliver(message!, 3)).toBe(true);
  expect(sent.map((email) => JSON.parse(email))).toMatchObject([
    {
      from: { name: "Tom & Asha's school", email: "hello@school.example" },
      to: "asha@home.example",
      replyTo: "office@school.example",
      subject: "Hello",
    },
  ]);
});

it("sends each member of staff an email of their own", async () => {
  const site = await openSite({ staff: ["mira@school.example", "jon@school.example"] });
  await site.send({ to: "staff", once: "locker:4" });
  await site.send({ to: "staff", once: "locker:4" });
  expect((await site.emails()).map(({ to }) => to).toSorted()).toEqual([
    "jon@school.example",
    "mira@school.example",
  ]);
});

it("writes a page with links from plain paragraphs, and trusts no text", async () => {
  const site = await openSite();
  await site.send({
    to: "asha@home.example",
    subject: "Booked by\r\n<b>Ravi</b>",
    text: "Dear <script>alert(1)</script>,\n\nsee https://school.example/b?a=1&c=2.\nBye",
  });
  const [email] = await site.emails();
  expect(email).toMatchObject({
    subject: "Booked by <b>Ravi</b>",
    text: "Dear <script>alert(1)</script>,\n\nsee https://school.example/b?a=1&c=2.\nBye\n\n-- \nTom & Asha's school",
  });
  expect(email?.html).toContain("Tom &amp; Asha's school");
  expect(email?.html).toContain("Dear &lt;script&gt;alert(1)&lt;/script&gt;,</p>");
  expect(email?.html).toContain(
    'see <a href="https://school.example/b?a=1&amp;c=2">https://school.example/b?a=1&amp;c=2</a>.<br>Bye</p>',
  );
});

it("tells the caller that an address can't be right", async () => {
  const site = await openSite();
  expect(await site.send({ to: "asha@home" })).toMatchObject({
    refused: { code: "invalid", fields: ["to"] },
  });
  expect(await site.send({ to: "a@home.example, b@home.example" })).toMatchObject({
    refused: { code: "invalid", fields: ["to"] },
  });
});

it("sends through a provider that the site brings", async () => {
  const sent: OutgoingEmail[] = [];
  const provider = defineEmailProvider({
    secrets: ["POST_KEY"],
    async send(email, { POST_KEY }) {
      if (email.to === "gone@home.example") return { refused: `No mailbox (${POST_KEY})` };
      sent.push(email);
    },
  });
  const site = await openSite({
    answer: async (request) => {
      const { handler, input } = await request.json<{ handler: string; input: OutgoingEmail }>();
      expect(handler).toBe("provider:email.send");
      return Response.json({ ok: (await provider.send(input, { POST_KEY: "key" })) ?? null });
    },
  });
  await site.send({ to: "asha@home.example" });
  await site.send({ to: "gone@home.example" });
  const done = [];
  for (const message of site.queue) done.push(await site.deliver(message));
  expect(done).toEqual([true, true]);
  expect(sent).toMatchObject([{ to: "asha@home.example", from: { name: "Tom & Asha's school" } }]);
});
