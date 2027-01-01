import { Email } from "@repo/email";
import { prepareDraft } from "@repo/email/runtime";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { resolveDestinations } from "../../src/runtime.ts";
import { openSite } from "../site.ts";

const editor = {
  staff: {
    id: "editor",
    name: "Edda",
    email: "edda@school.example",
    permissions: ["settings.edit"],
    hasAuthenticator: false,
    passedSecondStep: false,
    language: "en",
  },
} as const;

async function queue(
  site: Awaited<ReturnType<typeof openSite>>,
  ...recipients: readonly ({ accountId: string } | { email: string })[]
) {
  const { destinations } = await site.during(
    resolveDestinations({
      kind: "custom",
      recipients,
    }),
  );
  const saved = await site.mail(
    "email.save_draft",
    {
      expected: null,
      document: { subject: "Rehearsal", language: "en-GB", parts: [{ text: "Meet at 9." }] },
    },
    editor,
  );
  const draft = await site.during(
    prepareDraft(() => Effect.succeed([]), saved),
    editor,
  );
  const communication = crypto.randomUUID();
  await site.during(
    Email.use(({ queueApproved }) => queueApproved({ communication, draft, destinations })),
  );
  return communication;
}

it("never follows a verified account to a different address or sends to the old one", async () => {
  const site = await openSite({
    accounts: { join: "app", signInWith: [] },
    pages: { signIn: "/login" },
  });
  const asha = { id: "asha", email: "asha@home.example", emailVerified: true };
  const member = await site.call("accounts.sync", asha);
  const jo = await site.call("accounts.sync", {
    id: "jo",
    email: "jo@home.example",
    emailVerified: true,
  });
  const communication = await queue(site, { accountId: member.id }, { accountId: jo.id });
  await site.call("accounts.sync", { ...asha, email: "new@home.example" });
  expect(await site.emails()).toMatchObject([{ to: "jo@home.example", subject: "Rehearsal" }]);
  expect(await site.mail("email.summary", { communication }, editor)).toEqual([
    { state: "captured", count: 1 },
    { state: "skipped", count: 1 },
  ]);
});

it("checks a guest alias against new inbox blocks before dispatch", async () => {
  const site = await openSite();
  const { id } = await site.call("accounts.add", {
    person: { email: "ben@gmail.com" },
    invite: null,
  });
  await queue(site, { email: "ben+class@gmail.com" }, { email: "jo@home.example" });
  await site.call("accounts.block", { id });
  expect(await site.emails()).toMatchObject([{ to: "jo@home.example" }]);
});
