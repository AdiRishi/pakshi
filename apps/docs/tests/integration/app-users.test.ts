/// <reference types="@cloudflare/vitest-plugin/types" />
/// <reference types="@cloudflare/workers-types" />
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { site } from "../../src/site";
import worker from "../../src/worker";
import { local } from "../local";

it("shows a note only to its owner when two app users share an email address", async () => {
  const mailbox = { email: "family@example.com", emailVerified: true };
  const asha = { ...mailbox, id: "user_asha", name: "Asha" };
  const ravi = { ...mailbox, id: "user_ravi", name: "Ravi" };
  const notes = (user: typeof asha | null) =>
    worker.fetch(
      new Request("https://site.test/api/notes"),
      { ...env, SESSIONS: { current: async () => user } },
      createExecutionContext(),
    );

  const visitor = await local.visitor();
  await visitor.run(async () => {
    const owner = await site.system.accounts.sync(asha);
    await site.system.data.notes.create({ accountId: owner.id, text: "Ask about the ferry." });
  });

  const own = await notes(asha);
  expect(own.status).toBe(200);
  expect(await own.json()).toMatchObject([{ text: "Ask about the ferry." }]);
  const other = await notes(ravi);
  expect(other.status).toBe(200);
  expect(await other.json()).toEqual([]);
  expect((await notes(null)).status).toBe(401);
});
