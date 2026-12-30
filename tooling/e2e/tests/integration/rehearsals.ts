import { defineExtension } from "@pakshi/module";
import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { field, money, records } from "pakshi";

export const rehearsals = defineExtension({
  id: "rehearsals",
  permissions: { "bookings.approve": "Approve rehearsals" },
  data: {
    bookings: records({
      fields: { singer: field.text(), approved: field.boolean({ default: false, staff: "read" }) },
    }),
  },
  setup(own) {
    own.action("bookings", "approve", {
      label: "Approve rehearsal",
      confirm: "Reserve the room for this singer.",
      needs: "bookings.approve",
      when: { approved: false },
      async run({ record }) {
        await own.system.data.bookings.update(
          record.id,
          { approved: true },
          { if: { version: record.version, approved: false } },
        );
        return "Rehearsal approved.";
      },
    });
    own.report("decisions", {
      label: "Rehearsal decisions",
      needs: ["bookings.read", "bookings.approve"],
      columns: { reviewer: field.text() },
      rows: ({ staff }) => [{ reviewer: staff.can("bookings.approve") ? staff.name : "Reader" }],
    });
    own.tile("pending", {
      label: "Pending rehearsals",
      needs: "bookings.approve",
      run: async () => ({
        value: await own.system.data.bookings.count({ where: { approved: false } }),
      }),
    });
    own.action("bookings", "cancel", {
      label: "Cancel rehearsal",
      needs: "bookings.edit",
      input: { singer: field.text() },
      async run({ record, input, refuse }) {
        if (input.singer !== record.singer) refuse("Check the singer on this booking.");
        await own.system.data.bookings.delete(record.id);
        return "Rehearsal cancelled.";
      },
    });
    own.report("seats", {
      label: "Rehearsal seats",
      needs: "any staff",
      columns: {
        reader: field.text(),
        singer: field.text(),
        fee: field.money({ currency: "GBP" }),
      },
      async rows({ staff }) {
        const bookings = await own.system.data.bookings.all();
        return bookings.map(({ singer }) => ({
          reader: staff.email,
          singer: staff.can("bookings.read") ? singer : "Reserved",
          fee: money(12.5, "GBP"),
        }));
      },
    });
    return { book: (singer: string) => own.system.data.bookings.create({ singer }) };
  },
});

const address = "http://127.0.0.1";
const send = (request: Request) => env.RUNTIME.fetch(request);
const runtime = connectToRuntime({ send, address, leave: async () => null });
export const owner = createStaffClient({ send: runtime.askAsStaff });

/** Studio in the browser of a colleague who has no authenticator app. */
export async function openAs(role: string, called: string = role) {
  const { url } = await owner.call("staff.invite", { email: `${called}@choir.example`, role });
  let cookie = "";
  const sendAsMember = async (path: string, init: RequestInit) => {
    const headers = { Origin: address, Cookie: cookie };
    const response = await send(new Request(address + path, { ...init, headers }));
    const cookies = response.headers.getSetCookie().map((one) => one.split(";")[0]);
    if (cookies.length) cookie = cookies.join("; ");
    return response;
  };
  const studio = createStaffClient({ send: sendAsMember });
  await studio.signIn("sign_in.accept_invitation", {
    token: new URL(url).hash.slice(1),
    name: role,
    password: "correct horse battery",
    getsEmails: false,
  });
  return { ...studio, sendAsMember };
}
