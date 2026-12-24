import { moduleSettings, cloudflare, releaseAssets } from "@repo/publish-worker";
import { afterEach, expect, test, vi } from "vitest";

const auth = { accountId: "a".repeat(32), token: "management-token" };
afterEach(() => vi.unstubAllGlobals());

test("a release keeps the hashed scripts that open pages of the one before still load", () => {
  const files = (...paths: string[]) => paths.map((path) => ({ path, bytes: Buffer.from(path) }));
  const kept = releaseAssets(
    files("assets/walk-DWWq-3Ak.js", "favicon.ico"),
    files("assets/walk-BOypkAGK.js", "assets/withdrawn.html"),
  );
  expect(kept.map(({ path }) => path).toSorted()).toEqual([
    "assets/walk-BOypkAGK.js",
    "assets/walk-DWWq-3Ak.js",
    "favicon.ico",
  ]);
});

test("a Runtime gets only the operator's settings for its own modules, and none in a simulation", () => {
  const settings = {
    PAKSHI_EMAIL_FROM: "walks@example.com",
    PAKSHI_FORMS_DUTY_EMAIL: "duty@example.com",
    PATH: "/usr/bin",
  };
  const config = { modules: [{ id: "email", runtime: "@pakshi/email-runtime", options: {} }] };
  expect(moduleSettings({ mode: "production", settings, config })).toEqual({
    PAKSHI_EMAIL_FROM: "walks@example.com",
  });
  expect(moduleSettings({ mode: "simulated", settings, config })).toEqual({});
});

test("Cloudflare errors preserve status and codes without repeating provider output", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json(
      { success: false, errors: [{ code: 10021, message: auth.token }] },
      { status: 400 },
    ),
  );
  await expect(cloudflare(auth, "/workers/scripts/walks")).rejects.toMatchObject({
    status: 400,
    codes: [10021],
    message: expect.not.stringContaining(auth.token),
  });
});
