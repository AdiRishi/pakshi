import { defineSite, field, form, records } from "pakshi";
import { expect, it, vi } from "vitest";

import { openSite } from "./support/site-worker.ts";

const makeSite = () =>
  defineSite({
    name: "Saanjh",
    timeZone: "Europe/London",
    languages: ["en-GB"],
    email: { from: "hello@saanjh.example" },
    accounts: { join: "anyone" },
    secrets: ["SMS_KEY"],
    data: {
      notes: records({ owned: true, fields: { text: field.text() } }),
      enquiries: form({ fields: { name: field.text() } }),
    },
  });

it("never mixes up two visitors at the same time", async () => {
  const site = makeSite();
  const { visit } = openSite(site, {
    async answer({ visitor }) {
      // The first to ask is the last to get an answer.
      await new Promise((resolve) => setTimeout(resolve, visitor?.session === "asha" ? 20 : 1));
      return { id: visitor?.session ?? null, email: "", name: null };
    },
  });
  const whoAmI = async (session: string) => {
    const { result } = await visit(
      async () => [await site.accounts.current(), await site.accounts.current()],
      `__Host-pakshi-session=${session}`,
    );
    return result.map((account) => account?.id);
  };

  expect(await Promise.all([whoAmI("asha"), whoAmI("ravi")])).toEqual([
    ["asha", "asha"],
    ["ravi", "ravi"],
  ]);
});

it("sends a visitor who isn't signed in to the sign-in page, and back to where they were", async () => {
  const site = makeSite();
  const refused = { _tag: "Refusal", code: "signed_out", message: "Nobody is signed in." } as const;
  const { visit } = openSite(site, { answer: () => ({ refused }) });
  const redirect = await visit(() => site.data.notes.mine.list()).catch(
    (thrown: Response) => thrown,
  );

  expect(redirect).toBeInstanceOf(Response);
  expect(redirect instanceof Response && redirect.headers.get("Location")).toBe(
    "https://saanjh.example/pakshi/sign-in?returnTo=%2Fcourses%3Fpage%3D2",
  );
});

it("gives a new browser a cookie only once the Runtime keeps something for it", async () => {
  const site = makeSite();
  const read = () => site.data.notes.count();
  const reading = openSite(site, { answer: () => 0 });
  const { response: afterReading } = await reading.visit(read);
  expect(afterReading.headers.get("Set-Cookie")).toBeNull();

  const writing = openSite(site, { answer: () => 0, remembersGuest: true });
  const { response } = await writing.visit(async () => [await read(), await read()]);
  const [first, second] = writing.calls.map(({ visitor }) => visitor?.guest);
  expect(first).toBe(second);
  expect(response.headers.get("Set-Cookie")).toBe(
    `__Host-pakshi-guest=${first}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax; Secure`,
  );
});

it("runs a handler for the Runtime alone, without a visitor and with the name of its run", async () => {
  const site = makeSite();
  site.on("form.submitted", async ({ record, eventId }) => {
    await site.email.send({
      to: "staff",
      subject: `${record.name}, ${record.createdAt.getFullYear()}`,
      text: `${eventId} ${site.secrets.SMS_KEY} ${site.url("/desk")}`,
    });
  });
  const { open, handle, calls, readDefinition } = openSite(site);
  const input = {
    eventId: "e1",
    collection: "enquiries",
    record: { id: "r1", name: "Asha", createdAt: { $date: "2027-02-14T09:00:00.000Z" } },
  };

  const body = JSON.stringify({ handler: "event:form.submitted", input, run: "e1" });
  for (const Authorization of ["Bearer wrong", "Bearer undefined", ""]) {
    const init = { method: "POST", headers: { Authorization }, body };
    expect((await open("/pakshi/handle", init)).status).toBe(404);
    expect((await open("/pakshi/definition", { headers: { Authorization } })).status).toBe(404);
  }
  expect(calls).toEqual([]);

  expect(await handle("event:form.submitted", input, "e1")).toEqual({ ok: null });
  expect(calls).toMatchObject([
    {
      call: "email.send",
      visitor: null,
      run: "e1",
      input: { subject: "Asha, 2027", text: "e1 sms-1 https://saanjh.example/desk" },
    },
  ]);
  expect((await readDefinition()).handlers.events).toEqual(["form.submitted"]);
});

it("tells staff why an action was refused, and hides nothing from the log when it broke", async () => {
  const site = makeSite();
  site.action("notes", "move", {
    label: "Move",
    run: () => void site.at("2027-03-28", "01:30"),
  });
  site.action("notes", "break", {
    label: "Break",
    run: () => {
      throw new Error("No such room.");
    },
  });
  const { handle } = openSite(site);
  const log = vi.spyOn(console, "error").mockReturnValue();

  expect(await handle("action:notes.move", {})).toEqual({
    ok: { refused: "The clocks skip 01:30 on 2027-03-28. Choose another time." },
  });
  expect(await handle("action:notes.break", {})).toEqual({ failed: "No such room." });
  expect(log).toHaveBeenCalledOnce();
});

it("passes Pakshi's own pages and files on to the Runtime", async () => {
  const { open, forwarded } = openSite(makeSite());
  expect(await (await open("/pakshi/files/f1/a.jpg")).text()).toBe("from the Runtime");
  expect(forwarded).toEqual(["/pakshi/files/f1/a.jpg"]);
});
