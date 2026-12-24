import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { D1Database } from "@cloudflare/workers-types";
import auth from "@pakshi/auth-runtime";
import { Email, type EmailMessage } from "@pakshi/email-service";
import { defineModule } from "@pakshi/runtime";
import { openModules } from "@repo/module-fixture";
import { createBackup, restoreBackup } from "@repo/recovery-kit";
import { Effect, Layer, Schema } from "effect";

import { loadCopy, localSource, siteBuild, twoDatabases } from "./database.ts";

const run = Effect.runPromise;
const origin = "https://walks.example";
const visitor = "kim@example.org";

/** Stands in for Cloudflare Email Service. */
const mailTo = (sent: EmailMessage[]) =>
  defineModule({
    name: "email",
    options: Schema.Struct({}),
    provides: [Email],
    layer: () => {
      const deliver = (message: EmailMessage) => Effect.sync(() => void sent.push(message));
      const unused = () => assert.fail("Auth sends its codes at once.");
      return Layer.succeed(Email, { deliver, send: unused, save: unused });
    },
    make: () => Effect.succeed({}),
  });

/** The site on one database, for a visitor who keeps the cookie of each sign-in. */
async function open(db: D1Database) {
  const sent: EmailMessage[] = [];
  const unused = () => assert.fail("Sign-in keeps no files.");
  const site = await run(
    openModules(
      {
        db,
        files: {
          put: unused,
          get: unused,
          delete: unused,
          createMultipartUpload: unused,
          resumeMultipartUpload: unused,
        },
        limiter: { limit: async () => ({ success: true }) },
      },
      { modules: [auth, mailTo(sent)] },
    ),
  );
  const send = (path: string, body: Record<string, string>) =>
    run(
      site.during((visit) =>
        site.release.request(
          "auth",
          new Request(`${origin}/__pakshi/auth/${path}`, {
            method: "POST",
            headers: {
              origin,
              "Content-Type": "application/json",
              "CF-Connecting-IP": "192.0.2.1",
            },
            body: JSON.stringify(body),
          }),
          visit,
        ),
      ),
    );
  const cookieOf = (response: Response) =>
    response.headers.get("Set-Cookie")?.split(";")[0] ?? assert.fail("Nobody signed in.");
  const newestCode = () =>
    /\d{6}/u.exec(sent.at(-1)?.text ?? "")?.[0] ?? assert.fail("No code was sent.");
  return {
    send,
    cookieOf,
    async requestCode() {
      const type = "sign-in";
      const response = await send("email-otp/send-verification-otp", { email: visitor, type });
      assert.equal(response.status, 200);
      return newestCode();
    },
    async enterCode(otp: string) {
      return cookieOf(await send("sign-in/email-otp", { email: visitor, otp }));
    },
    async setPassword(password: string) {
      await send("email-otp/request-password-reset", { email: visitor });
      const otp = newestCode();
      const response = await send("email-otp/reset-password", { email: visitor, otp, password });
      assert.equal(response.status, 200);
    },
    user: (cookie: string) =>
      run(site.call<{ id: string } | null>("auth", "currentUser", "user:" + cookie, null)),
  };
}

await test("a restored site has its visitors but none of their sessions, passwords or codes", async (context) => {
  using root = mkdtempDisposableSync(join(tmpdir(), "sign-in-"));
  const { DB, RESTORED } = await twoDatabases(context);
  const original = await open(DB);
  const password = "a long enough password";
  await original.enterCode(await original.requestCode());
  await original.setPassword(password);
  const cookie = original.cookieOf(
    await original.send("sign-in/email", { email: visitor, password }),
  );
  const unused = await original.requestCode();
  const kim = await original.user(cookie);
  assert.ok(kim);

  const archive = join(root.path, "archive");
  const directory = join(root.path, "inspection");
  await createBackup({
    directory: archive,
    mode: "production",
    build: siteBuild({
      modules: ["auth", "email"].map((id) => ({
        id,
        runtime: `@pakshi/${id}-runtime`,
        options: {},
      })),
    }),
    identity: {
      host: "standalone",
      project: "walks",
      databaseId: "walks-db",
      deployment: 1,
      runtimeVersion: "walks-1",
    },
    source: localSource(DB),
  });
  const { results } = await DB.prepare(
    "SELECT token AS secret FROM auth_private_session UNION SELECT password FROM auth_private_account WHERE password IS NOT NULL",
  ).all<{ secret: string }>();
  assert.equal(results.length, 2);
  const saved = readFileSync(join(archive, "database.sqlite"));
  for (const { secret } of [...results, { secret: unused }])
    assert.equal(saved.includes(secret), false);

  await restoreBackup({ archive, directory });
  await loadCopy(join(directory, "database.sqlite"), RESTORED);
  const restored = await open(RESTORED);
  assert.equal(await restored.user(cookie), null);
  const withPassword = await restored.send("sign-in/email", { email: visitor, password });
  assert.equal(withPassword.status, 401);
  const withOldCode = await restored.send("sign-in/email-otp", { email: visitor, otp: unused });
  assert.equal(withOldCode.status, 400);
  const again = await restored.enterCode(await restored.requestCode());
  assert.deepEqual(await restored.user(again), kim);
});
