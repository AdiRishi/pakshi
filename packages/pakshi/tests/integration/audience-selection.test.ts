import { fromPakshi } from "@repo/definition/hosting";
import type { HandleAnswer, Json } from "@repo/definition/wire";
import { field } from "pakshi";
import { expect, it } from "vitest";

import { guestsOf, school } from "../support/guest-list.ts";
import { inHandlers, openSite } from "../support/site-worker.ts";

const press = {
  id: "mira",
  name: "Mira",
  press: "one",
  selection: "attendees",
  button: null,
  permissions: ["guests.read"],
  hasAuthenticator: false,
  passedSecondStep: false,
};

async function handle(worker: ReturnType<typeof openSite>, handler: string, input: Json = {}) {
  const body = JSON.stringify({
    handler: "selection:" + handler,
    input,
    run: null,
    pressedBy: press,
  });
  const response = await worker.open("/pakshi/handle", { method: "POST", body }, fromPakshi);
  const answer: HandleAnswer = await response.json();
  return answer;
}

it("prevents a nested handler from starting a workflow during selection", async () => {
  const site = school();
  const pending: unknown[] = [];
  inHandlers(() => {
    const reminder = site.workflow("reminder", { input: {}, async run() {} });
    site.job("schedule", {
      cron: "0 1 * * *",
      run: () => reminder.start({}, { id: "one" }),
    });
  });
  const worker = openSite(site, {
    workflows: {
      async createBatch({ instances }) {
        pending.push(...instances);
        return { errors: [] };
      },
      async get() {
        throw new Error("No workflow has started.");
      },
    },
  });
  const answer = await handle(worker, "job:schedule", {});
  expect(pending).toEqual([]);
  expect(answer).toMatchObject({ failed: expect.stringContaining("workflow") });
  expect(await worker.handle("job:schedule", {})).toEqual({ ok: null });
  expect(pending).toMatchObject([{ params: { workflow: "reminder", pressedBy: null } }]);
});

const opened = { input: {}, email: "mira@school.example" };

it("keeps both readers on the same press across yields while another request writes", async () => {
  const site = school();
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  inHandlers(() => {
    site.audience("guests", {
      label: "Guests",
      needs: "guests.read",
      async *recipients({ staff, data }) {
        if (!staff.can("guests.read")) throw new Error("Missing read access");
        yield { email: staff.email };
        for await (const row of data.guests.all()) yield { email: row.email };
        paused.resolve();
        await resume.promise;
        yield* guestsOf(site);
      },
    });
  });
  const worker = openSite(site, {
    answer: ({ call, pressedBy }) => {
      if (call === "data.write" && pressedBy === null) return [{ id: "one" }];
      if (pressedBy?.selection !== press.selection || pressedBy.id !== press.id)
        return { failed: "Missing staff selection" };
      if (call === "audience.open") return opened;
      return { items: [{ email: "guest@school.example" }], nextCursor: null, total: null };
    },
  });
  const response = handle(worker, "audience:guests");
  await Promise.race([paused.promise, response]);
  await worker.visit(() => site.system.data.guests.create({ email: "other@school.example" }));
  resume.resolve();
  expect(await response).toEqual({
    ok: {
      recipients: [
        { email: "mira@school.example" },
        { email: "guest@school.example" },
        { email: "guest@school.example" },
      ],
    },
  });
});

it("uses only the filter input authorized for this release", async () => {
  const site = school();
  inHandlers(() =>
    site.audience("guests", {
      label: "Guests",
      needs: "guests.read",
      input: { email: field.text() },
      collection: "guests",
      to: "email",
      where: ({ input }) => ({ email: input.email }),
    }),
  );
  const input = { email: "one@school.example" };
  const worker = openSite(site, { answer: () => ({ ...opened, input }) });
  expect(await handle(worker, "audience:guests", { email: "other@school.example" })).toEqual({
    ok: { where: input },
  });
});

it("iterates a thenable result past the 1,000 row limit for await", async () => {
  const site = school();
  inHandlers(() =>
    site.audience("guests", {
      label: "Guests",
      needs: "guests.read",
      recipients: ({ data }) => data.guests.all(),
    }),
  );
  const worker = openSite(site, {
    answer: ({ call }) =>
      call === "audience.open"
        ? opened
        : {
            items: Array.from({ length: 1001 }, (_, n) => ({ email: n + "@school.example" })),
            nextCursor: null,
            total: null,
          },
  });
  expect(await handle(worker, "audience:guests")).toMatchObject({
    ok: { recipients: expect.arrayContaining([{ email: "1000@school.example" }]) },
  });
});

it.each(["failed", "over limit"])("returns no recipients when iteration is %s", async (reason) => {
  const site = school();
  inHandlers(() =>
    site.audience("guests", {
      label: "Guests",
      needs: "guests.read",
      async *recipients() {
        yield { email: "one@school.example" };
        if (reason === "failed") throw new Error("Directory unavailable");
        for (let index = 0; index < 10_000; index++) yield { accountId: String(index) };
      },
    }),
  );
  const result = await handle(openSite(site, { answer: () => opened }), "audience:guests");
  expect(result).toEqual({
    failed: expect.stringContaining(reason === "failed" ? "Directory unavailable" : "10,000"),
  });
});
