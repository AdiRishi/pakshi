import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync } from "node:fs";
import { test } from "node:test";

import { forms, members, records, seal } from "@repo/cloudflare-account";
import * as Schema from "effect/Schema";

import { account } from "./host.ts";

await test("another checkout deploys with only the account's credentials, and visitors stay signed in", async (context) => {
  const { publish, page, site, call, operate, staffApi } = await account(context);
  const first = await publish(seal("members", members));
  const send = (path: string, body: Schema.Json) =>
    fetch(site + "/__pakshi/auth/" + path, {
      method: "POST",
      headers: { origin: site, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const email = "camille@example.com";
  await send("email-otp/send-verification-otp", { email, type: "sign-in" });
  const messages = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ text: Schema.String })))(
    await (await operate("email/testInbox")).json(),
  );
  const [otp = ""] = /\b\d{6}\b/u.exec(messages[0]?.text ?? "") ?? [];
  const verified = await send("sign-in/email-otp", { email, otp });
  assert.equal(verified.status, 200, await verified.text());
  const cookie = verified.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");

  mkdirSync("second-checkout");
  process.chdir("second-checkout");
  // It doesn't have to know that this is a test site, which needs no mail settings.
  const second = await publish(seal("directory", members), {});
  assert.equal(await page(), "directory");
  assert.equal(second.databaseId, first.databaseId);
  assert.equal(statSync(second.headerFile).mode & 0o777, 0o600);
  assert.equal(readFileSync(second.headerFile, "utf8"), readFileSync(first.headerFile, "utf8"));
  assert.equal((await staffApi("/modules")).status, 200);
  assert.partialDeepStrictEqual(await call("auth/currentUser", { cookie }), { email });
});

const readEntries = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      entries: Schema.optionalKey(
        Schema.Array(Schema.Struct({ fields: Schema.optionalKey(Schema.JsonObject) })),
      ),
    }),
  ),
);

await test("Studio follows the order of the code, also when only the order changed", async (context) => {
  const { publish, operate } = await account(context);
  const text = { type: "text" };
  const visits = (fields: Record<string, typeof text>) =>
    publish(seal("visits", { modules: [records({ visits: { fields } })] }));
  const shown = async () => {
    const [group] = readEntries(await (await operate("studio/entries")).json());
    return Object.keys(group?.entries?.[0]?.fields ?? {});
  };
  await visits({ time: text, patient: text, email: text });
  assert.deepEqual(await shown(), ["time", "patient", "email"]);
  // The site has no workflows, so Studio has no page for them.
  assert.doesNotMatch(await (await operate("studio/entries")).text(), /workflows/u);
  await visits({ patient: text, time: text, email: text });
  assert.deepEqual(await shown(), ["patient", "time", "email"]);
});

await test("visitors get every public file, with the site's own rules for them", async (context) => {
  const { publish, page, site } = await account(context);
  const file = (path: string, text: string) => ({ path, bytes: Buffer.from(text) });
  await publish(
    seal(
      "files",
      { modules: [forms()] },
      {
        assets: [
          file("menu.pdf", "%PDF-1.7 Menu"),
          file(".well-known/security.txt", "Contact: mailto:walks@example.com"),
          file("film.mp4", "film"),
          file("print@2x.css", "p {}"),
          file("_headers", "/menu.pdf\n  X-Robots-Tag: noindex"),
        ],
        workerFirst: ["/*.mp4"],
      },
    ),
  );
  const menu = await fetch(site + "/menu.pdf");
  assert.equal(await menu.text(), "%PDF-1.7 Menu");
  assert.equal(menu.headers.get("Content-Type"), "application/pdf");
  assert.equal(menu.headers.get("X-Robots-Tag"), "noindex");
  assert.equal(await page("/.well-known/security.txt"), "Contact: mailto:walks@example.com");
  // The site's own code answers here, so that it can send part of a film.
  assert.equal(await page("/film.mp4"), "files");
});

await test("simultaneous deployments take turns", async (context) => {
  const { publish, page } = await account(context);
  await publish(seal("calendar", { modules: [forms()] }));
  const releases = await Promise.all([
    publish(seal("map", { modules: [forms()] })),
    publish(seal("list", { modules: [forms()] })),
  ]);
  const [earlier, later] = releases.toSorted((a, b) => a.deployment - b.deployment);
  assert.deepEqual([earlier?.deployment, later?.deployment], [2, 3]);
  assert.ok((await page("/api/ready")).startsWith(later?.buildId + ":walks-runtime:"));
});
