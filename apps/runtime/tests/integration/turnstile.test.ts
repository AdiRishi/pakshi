import { readLocalUsageReport } from "@repo/module/usage";
import { expect, it } from "vitest";

import { onSite, openSite, readEmails, settle, siteOf, askAsSite } from "../support/studio.ts";
import { run } from "../support/usage.ts";
import { openVisitor } from "../support/visitor.ts";

const site = siteOf({
  turnstile: true,
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  collections: {
    contact: { made: "form", fields: { message: { kind: "text" } }, notify: ["desk@site.example"] },
    plain: { made: "form", turnstile: false, fields: { message: { kind: "text" } } },
  },
});
const post = (name: string, values: Record<string, string>) =>
  onSite("/pakshi/forms/" + name, {
    method: "POST",
    body: new URLSearchParams({ message: "Hello", ...values }),
    headers: { Accept: "application/json" },
  });

it("refuses a direct form post before saving or notifying, and lets verified autofill submit immediately", async () => {
  await openSite(site);
  expect(await (await onSite("/pakshi/turnstile")).json()).toEqual({ sitekey: "local" });
  expect((await post("contact", { "pakshi.waited": "60000" })).status).toBe(422);
  expect((await post("contact", { "pakshi.turnstile": "local-email_code" })).status).toBe(422);
  await settle();
  expect(await readEmails()).toEqual([]);
  const verified = await post("contact", {
    "pakshi.turnstile": "local-fa75cafcc9f6de54388e7b3e52a415a8",
  });
  expect(await verified.json()).toMatchObject({ sent: true });
  await settle();
  expect((await readEmails()).map(({ to }) => to)).toEqual(["desk@site.example"]);
  const report = await run(
    readLocalUsageReport({ now: Date.now() + 1000, days: 1, currency: "USD", freshSince: 0 }),
  );
  expect(
    report.meters.find((entry) => entry.meter === "turnstile.form.rejected")?.today,
  ).toMatchObject({ total: 2 });
  expect(JSON.stringify(report)).not.toContain("Hello");
});

it("retains the timing and honeypot checks on the deliberate no-script path", async () => {
  await openSite(site);
  expect((await post("plain", {})).status).toBe(422);
  expect((await post("plain", { "pakshi.waited": "60000", "pakshi.website": "spam" })).status).toBe(
    422,
  );
  expect(await (await post("plain", { "pakshi.waited": "60000" })).json()).toMatchObject({
    sent: true,
  });
});

it("requires proof for initial requests and resends through both email entry points", async () => {
  await openSite(site);
  const { visit } = openVisitor();
  const email = "reader@site.example";
  const initial = await visit("/sign-in", { email });
  expect(initial.status).toBe(422);
  expect(await initial.text()).toContain(email);
  const browser = { origin: "https://site.example", reads: "en" };
  const direct = await askAsSite("accounts.send_code", { email, browser, signingIn: null }, null, {
    guest: "visitor",
  });
  expect(await direct.json()).toMatchObject({ refused: { code: "invalid" } });
  const resend = await askAsSite(
    "accounts.send_code",
    {
      email: null,
      browser,
      signingIn: encodeURIComponent(JSON.stringify({ sentTo: email, isNew: false })),
    },
    null,
    { guest: "visitor" },
  );
  expect(await resend.json()).toMatchObject({ refused: { code: "invalid" } });
  await settle();
  expect(await readEmails()).toEqual([]);
  const sent = await visit("/sign-in", { email, "pakshi.turnstile": "local-email_code" });
  expect(sent.status).toBe(200);
  expect(await sent.text()).toContain('data-pakshi-verify="email_code"');
  expect((await visit("/sign-in", { email })).status).toBe(422);
  await settle();
  expect(await readEmails()).toHaveLength(1);
});
