import {
  activeDeployment,
  moduleSettings,
  cloudflare,
  registerWorkflow,
  releaseAssets,
} from "@repo/publish-worker";
import * as Schema from "effect/Schema";
import { afterEach, expect, test, vi } from "vitest";

const auth = { accountId: "a".repeat(32), token: "management-token" };
const owner = "site-42";
function api(
  handle: (
    request: Request,
    path: string,
    body: FormData | undefined,
  ) => Response | Promise<Response>,
) {
  const fetcher: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname.replace(
      `/client/v4/accounts/${auth.accountId}/workers`,
      "",
    );
    return Promise.resolve(
      handle(request, path, init?.body instanceof FormData ? init.body : undefined),
    );
  };
  vi.stubGlobal("fetch", fetcher);
}

function success(result: Schema.Json, status = 200) {
  return Response.json({ success: true, errors: [], result }, { status });
}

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

test("an existing Worker under another owner's name cannot be adopted", async () => {
  api(() => success({ tags: ["other-owner"] }));
  await expect(activeDeployment(auth, "walks", owner)).rejects.toThrow(/does not belong/);
});

test("Cloudflare errors preserve status and codes without repeating provider output", async () => {
  api(() =>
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

test("recovery reads the active deployment, even when the same version was deployed twice", async () => {
  const versions = [{ version_id: "site-version", percentage: 100 }];
  api((_request, path) =>
    path === "/workers/walks"
      ? success({ tags: [owner] })
      : success({
          deployments: [
            { id: "rollback", versions },
            { id: "initial", versions },
          ],
        }),
  );
  await expect(activeDeployment(auth, "walks", owner)).resolves.toEqual({
    id: "rollback",
    versionId: "site-version",
  });
});

test("registration refuses to take over a workflow owned by a different Worker", async () => {
  api(() => success({ name: "walks", script_name: "tickets", class_name: "SiteWorkflow" }));
  await expect(registerWorkflow(auth, "walks")).rejects.toThrow(/expected Worker/u);
});
