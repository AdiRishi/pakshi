import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { resolveDestinations, stillAllowed } from "../../src/runtime.ts";
import { openSite } from "../site.ts";

const source = { collection: "bookings", id: "saturday", field: "originalContact" };
const app = () =>
  openSite({ accounts: { join: "app", signInWith: [] }, pages: { signIn: "/login" } });
const asha = { id: "student-42", email: "asha@home.example", emailVerified: true };

it("counts distinct addresses across a large mix of guests and accounts and sends nothing", async () => {
  const site = await openSite();
  const members = Array.from({ length: 1_005 }, (_, n) => ({ accountId: `member-${n}` }));
  await site.rows(
    `INSERT INTO accounts (id, email, email_proven, may_sign_in, created_at, updated_at)
    SELECT value, value || '@home.example', 1, 1, '2026-07-01', '2026-07-01' FROM json_each(?)`,
    JSON.stringify(members.map(({ accountId }) => accountId)),
  );
  const { destinations, counts } = await site.during(
    resolveDestinations({
      kind: "custom",
      recipients: [
        { email: " Member-1004@home.example " },
        { email: "guest@home.example" },
        ...members,
        { accountId: "member-0" },
        { email: "member-0@HOME.example" },
        { email: "guest+child@home.example" },
        { email: "Guest@home.example" },
        { email: "one@home.example, two@home.example" },
        { accountId: "gone" },
      ],
    }),
  );
  expect(counts).toEqual({ eligible: 1007, missing: 1, invalid: 1, excluded: 0, duplicate: 4 });
  expect(destinations).toHaveLength(1007);
  expect(destinations).toContainEqual({
    email: "member-1004@home.example",
    accountId: "member-1004",
    source: null,
  });
  expect(destinations).toContainEqual({
    email: "guest+child@home.example",
    accountId: null,
    source: null,
  });
  expect(await site.emails()).toEqual([]);
});

it("chooses a stable source for duplicates and keeps the original email field", async () => {
  const site = await openSite();
  const result = await site.during(
    resolveDestinations({
      kind: "collection",
      to: "email",
      rows: [
        { value: asha.email, source: { ...source, id: "sunday" } },
        { value: " Asha@home.example ", source },
        { value: null, source },
        { value: undefined, source },
        { value: "  ", source },
        { value: "asha", source },
        { value: 12, source },
      ],
    }),
  );
  expect(result).toEqual({
    destinations: [{ email: asha.email, accountId: null, source }],
    counts: { eligible: 1, missing: 3, invalid: 2, excluded: 0, duplicate: 1 },
  });
});

it("keeps a verified owner, skips an absent owner and never uses an app user ID as an account ID", async () => {
  const site = await app();
  const member = await site.call("accounts.sync", asha);
  const withoutAddress = await site.call("accounts.sync", {
    id: "phone",
    email: null,
    emailVerified: false,
  });
  const owner = { ...source, field: null };
  const result = await site.during(
    resolveDestinations({
      kind: "collection",
      to: "accountId",
      rows: [null, asha.id, withoutAddress.id, member.id].map((value) => ({
        value,
        source: owner,
      })),
    }),
  );
  expect(result).toEqual({
    destinations: [{ email: asha.email, accountId: member.id, source: owner }],
    counts: { eligible: 1, missing: 3, invalid: 0, excluded: 0, duplicate: 0 },
  });
});

it("rejects a malformed custom selection in full without returning its addresses", async () => {
  const site = await openSite();
  for (const recipients of [
    null,
    [
      ...Array.from({ length: 1_001 }, () => ({ email: asha.email })),
      { accountId: "other", email: asha.email },
    ],
    [{ email: asha.email }, { email: 12 }],
    [{ email: asha.email, source }],
    Array.from({ length: 10_001 }, () => ({ email: asha.email })),
  ]) {
    const failure = await site.during(
      Effect.flip(resolveDestinations({ kind: "custom", recipients })),
    );
    expect(failure).toMatchObject({ code: "invalid" });
    expect(JSON.stringify(failure)).not.toContain(asha.email);
  }
  expect(await site.emails()).toEqual([]);
});

it("does not restore an unverified or ambiguous account address through a raw duplicate", async () => {
  const site = await app();
  const member = await site.call("accounts.sync", asha);
  await site.call("accounts.sync", { ...asha, id: "other" });
  const pending = await site.call("accounts.sync", {
    id: "pending",
    email: "pending@home.example",
    emailVerified: false,
  });
  const result = await site.during(
    resolveDestinations({
      kind: "custom",
      recipients: [
        { email: "Pending@home.example" },
        { accountId: member.id },
        { accountId: pending.id },
        { email: asha.email },
      ],
    }),
  );
  expect(result.counts.excluded).toBe(4);
  expect(result.destinations).toEqual([]);
});

it("applies inbox blocks to raw aliases and accounts and rechecks an approved guest", async () => {
  const site = await openSite();
  const { id } = await site.call("accounts.add", {
    person: { email: "a.sha@gmail.com" },
    invite: null,
  });
  await site.rows("UPDATE accounts SET email_proven = 1 WHERE id = ?", id);
  const member = { email: "a.sha@gmail.com", accountId: id };
  const guest = { email: "asha+class@googlemail.com", accountId: null };
  expect(await site.during(stillAllowed(member))).toBe(true);
  expect(await site.during(stillAllowed(guest))).toBe(true);
  await site.call("accounts.block", { id });
  const result = await site.during(
    resolveDestinations({
      kind: "custom",
      recipients: [{ accountId: id }, { email: guest.email }, { email: "a.sha@gmail.com" }],
    }),
  );
  expect(result.counts.excluded).toBe(3);
  expect(result.destinations).toEqual([]);
  expect(await site.during(stillAllowed(guest))).toBe(false);
  expect(await site.during(stillAllowed(member))).toBe(false);
  expect(await site.emails()).toEqual([]);
});

it("drops a verified account when the current site no longer accepts its domain", async () => {
  const site = await openSite();
  const { id } = await site.call("accounts.add", { person: { email: asha.email }, invite: null });
  await site.rows("UPDATE accounts SET email_proven = 1 WHERE id = ?", id);
  const approved = { email: asha.email, accountId: id };
  expect(await site.during(stillAllowed(approved))).toBe(true);
  expect(await site.deploy({ join: { domains: ["school.example"] } })).toBeUndefined();
  expect(await site.during(stillAllowed(approved))).toBe(false);
  expect(await site.emails()).toEqual([]);
});

it("never replaces a reviewed account address after a change, lost verification or deletion", async () => {
  const site = await app();
  const { id } = await site.call("accounts.sync", asha);
  const approved = { email: asha.email, accountId: id };
  expect(await site.during(stillAllowed(approved))).toBe(true);
  await site.call("accounts.sync", { ...asha, email: "new@home.example" });
  expect(await site.during(stillAllowed(approved))).toBe(false);
  await site.call("accounts.sync", { ...asha, emailVerified: false });
  expect(await site.during(stillAllowed(approved))).toBe(false);
  await site.call("accounts.sync", asha);
  expect(await site.during(stillAllowed(approved))).toBe(true);
  await site.call("accounts.delete_user", { userId: asha.id });
  expect(await site.during(stillAllowed(approved))).toBe(false);
  const result = await site.during(
    resolveDestinations({ kind: "custom", recipients: [{ accountId: id }] }),
  );
  expect(result.counts.missing).toBe(1);
  expect(result.destinations).toEqual([]);
  expect(await site.emails()).toEqual([]);
});
