import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { createAccounts } from "@repo/cloud-client";
import { afterEach, assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import {
  cloudSession,
  linkProject,
  logout,
  savePrivateFile,
  selectedOrigin,
  startLogin,
} from "../../src/index.ts";

const other = "https://other.example.com";
let site: string;

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "pakshi-session-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const home = join(root, "home");
  site = join(root, "site");
  await Promise.all([mkdir(home), mkdir(site)]);
  vi.stubEnv("HOME", home);
  vi.stubEnv("PAKSHI_CLOUD_TOKEN", undefined);
  vi.stubEnv("PAKSHI_CLOUD_ORIGIN", undefined);
  assert(homedir() === home);
});
afterEach(() => vi.unstubAllEnvs());

async function control() {
  const token = "pk_cli_" + randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 60_000;
  let active = true;
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "application/json");
    if (request.method === "POST" && request.url === "/cloud/auth/device") {
      response.end(JSON.stringify({ code: "ABCDEF-012345", token, expiresAt }));
    } else if (request.headers.authorization !== "Bearer " + token || !active) {
      response.writeHead(401).end();
    } else if (request.method === "DELETE" && request.url === "/cloud/auth/session") {
      active = false;
      response.writeHead(204).end();
    } else if (request.url === "/cloud/auth/scopes") {
      response.end(
        JSON.stringify({
          project: "walks",
          organization: "club",
          scopes: ["source.read"],
          expiresAt,
        }),
      );
    } else {
      response.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => server[Symbol.asyncDispose]());
  const address = server.address();
  assert(address instanceof Object);
  const origin = "http://127.0.0.1:" + address.port;
  return { origin, token, account: createAccounts(origin, token) };
}

it("keeps the bearer out of the checkout and preserves each origin's project on logout", async () => {
  const { origin, token, account } = await control();
  const challenge = await startLogin({ origin, readOnly: true, cwd: site });
  expect(challenge.url).toBe(origin + "/cloud/login");
  await challenge.wait();
  await linkProject(other, "bikes", site);
  expect(await cloudSession(undefined, site)).toEqual({ origin, project: "walks", token });
  expect(await cloudSession(other, site)).toEqual({
    origin: other,
    project: "bikes",
    token: undefined,
  });
  const files = await readdir(site, { recursive: true, withFileTypes: true });
  for (const file of files.filter((entry) => entry.isFile())) {
    expect(await readFile(join(file.parentPath, file.name), "utf8")).not.toContain(token);
  }
  await logout(origin);
  expect(await cloudSession(origin, site)).toEqual({ origin, project: "walks", token: undefined });
  await expect(account.scopes()).rejects.toMatchObject({ status: 401 });
});

it("rejects a later approval when someone has relinked the directory during login", async () => {
  const { origin, account } = await control();
  await linkProject(origin, "walks", site);
  const challenge = await startLogin({ origin, readOnly: false, cwd: site });
  await linkProject(origin, "bikes", site);
  await expect(challenge.wait()).rejects.toThrow("project changed");
  expect(await cloudSession(origin, site)).toEqual({ origin, project: "bikes", token: undefined });
  await expect(account.scopes()).rejects.toMatchObject({ status: 401 });
});

it("saves one-time secrets only in a private directory", async () => {
  const path = await savePrivateFile("private test value");
  expect(path.startsWith(homedir() + "/")).toBe(true);
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  expect((await readFile(path, "utf8")).trim()).toBe("private test value");
  await chmod(join(homedir(), ".pakshi", "cloud"), 0o755);
  await expect(savePrivateFile("another private value")).rejects.toThrow("private");
});

it("does not follow symbolic links when writing project state", async () => {
  const redirect = join(site, ".pakshi");
  await symlink(homedir(), redirect);
  await expect(linkProject(other, "walks", site)).rejects.toThrow("real directories");
});

it("never forwards a CI credential to a different origin", async () => {
  vi.stubEnv("PAKSHI_CLOUD_ORIGIN", other);
  vi.stubEnv("PAKSHI_CLOUD_TOKEN", randomBytes(32).toString("hex"));
  await expect(cloudSession("https://third.example.com", site)).rejects.toThrow("different origin");
  await expect(logout()).rejects.toThrow("Unset PAKSHI_CLOUD_TOKEN");
});

it.each([
  "http://remote.example.com",
  "https://user@other.example.com",
  "https://other.example.com/path",
  "https://other.example.com?token=123",
])("rejects an unsafe control origin %s", async (origin) => {
  await expect(selectedOrigin(origin)).rejects.toThrow(/HTTPS|Cloud origin/u);
});
