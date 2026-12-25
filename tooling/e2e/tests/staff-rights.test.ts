import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { defineSite, field, money, records } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@choir.example" },
  payments: { currencies: { GBP: "stripe" } },
  roles: { helper: { label: "Helper", can: ["bookings.edit"] } },
  data: { bookings: records({ fields: { name: field.text() } }) },
});
const giveBackLater = site.workflow("give-back", {
  input: { bookingId: field.text() },
  run: ({ input, step }) =>
    step.do("give the money back", () => site.payments.refund({ bookings: input.bookingId })),
});
site.action("bookings", "cancel", {
  label: "Cancel and give the money back",
  needs: "bookings.edit",
  async run({ record }) {
    await site.payments.refund({ bookings: record.id });
    return "Cancelled.";
  },
});
site.action("bookings", "refund", {
  label: "Give the money back",
  needs: "payments.refund",
  async run({ record }) {
    await site.payments.refund({ bookings: record.id });
    return "Cancelled.";
  },
});
site.action("bookings", "cancel-later", {
  label: "Cancel tonight",
  needs: "bookings.edit",
  run: ({ record }) => giveBackLater.start({ bookingId: record.id }, { id: record.id }),
});

const local = await startTestSite(site);
afterAll(() => local.stop());

const address = "http://127.0.0.1";
const send = (request: Request) => env.RUNTIME.fetch(request);
const runtime = connectToRuntime({ send, address, write: async () => ({}) });
const owner = createStaffClient({ send: runtime.askAsStaff });

/** Studio in the browser of a colleague who has no authenticator app. */
async function openAs(role: "helper" | "manager") {
  const { url } = await owner.call("staff.invite", { email: `${role}@choir.example`, role });
  let cookie = "";
  const studio = createStaffClient({
    async send(path, init) {
      const headers = { Origin: address, Cookie: cookie };
      const response = await send(new Request(address + path, { ...init, headers }));
      const cookies = response.headers.getSetCookie().map((one) => one.split(";")[0]);
      if (cookies.length) cookie = cookies.join("; ");
      return response;
    },
  });
  await studio.signIn("sign_in.accept_invitation", {
    token: new URL(url).hash.slice(1),
    name: role,
    password: "correct horse battery",
    getsEmails: false,
  });
  return studio;
}

async function sellBooking() {
  const visitor = await local.visitor();
  const { id, url } = await visitor.run(() =>
    site.payments.start({
      title: "Evensong",
      amount: money(12.5, "GBP"),
      returnTo: "/",
      buyer: { email: "asha@home.example" },
      creates: { bookings: { name: "Asha" } },
    }),
  );
  await local.pay(url);
  const status = () => visitor.run(async () => (await site.payments.get(id))?.status);
  const [booking] = (await visitor.run(() => site.data.bookings.list())).items;
  return { bookingId: booking?.id ?? "", status };
}

it("gives money back through a button only for staff who may do it in Studio", async () => {
  const { bookingId, status } = await sellBooking();
  const press = async (studio: typeof owner, action: string) => {
    const input = { collection: "bookings", id: bookingId, action, language: "en-GB", input: {} };
    return studio.call("records.run_action", input);
  };
  const helper = await openAs("helper");
  // Neither button says that it gives money back, so Studio asked nobody for a code.
  const cannot = "This button can't give money back.";
  await expect(press(helper, "cancel")).rejects.toThrow(cannot);
  await expect(press(await openAs("manager"), "cancel")).rejects.toThrow(cannot);
  // The workflow goes on without the helper, and still only does what they may do.
  await press(helper, "cancel-later");
  await local.advance("1 minutes");
  expect(await status()).toBe("paid");
  // Trying it again would be refused again, so staff read what to do instead.
  const problems = await owner.call("attention.list", {});
  expect(problems).toContainEqual(
    expect.objectContaining({
      detail: expect.stringMatching(
        /This button can't give money back\. Whoever may give money back can do it under Payments\./u,
      ),
      failedJobs: { ids: [expect.any(String)], canRunAgain: false },
    }),
  );

  // Nor for a developer, who passes every second step on their own computer.
  await expect(local.press("bookings", "cancel", bookingId)).rejects.toThrow(cannot);
  await expect(press(helper, "refund")).rejects.toThrow("Your role doesn't include this.");
  expect(await local.press("bookings", "refund", bookingId)).toBe("Cancelled.");
  expect(await status()).toBe("refunded");
});
