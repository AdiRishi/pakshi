import { newDeployerKey } from "@repo/definition/hosting";
import { env } from "cloudflare:workers";
import { expect, it, onTestFinished, vi } from "vitest";

import { visit } from "../../src/visitors.ts";
import { fakeNamespace } from "../namespace.ts";

const name = "p--0123456789abcdef0123456789abcdef";
const other = "p--abcdef0123456789abcdef0123456789";
const expiry = (project: string) => `previews/${project}/until`;
const edge = {
  ...env,
  SITES_DOMAIN: "sites.example",
  SITES: fakeNamespace({}),
  PREVIEWS: fakeNamespace({
    [`try-${name}`]: () => new Response("Tea shop"),
    [`try-${other}`]: () => new Response("Coffee shop"),
  }),
  RUNTIMES: fakeNamespace({
    [`try-${name}--pakshi`]: () => new Response("Tea Studio"),
    [`try-${other}--pakshi`]: () => new Response("Coffee Studio"),
  }),
};
const open = (suffix: string, project = name) =>
  visit(new Request<unknown, {}>(`https://${project}${suffix}.sites.example/`), edge);

it("closes the review and its Studio at expiry even while both Workers still answer", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  await env.BUILDS.put(expiry(name), String(Date.now() + 1000));
  for (const [suffix, text] of [
    ["", "Tea shop"],
    ["--studio", "Tea Studio"],
  ] as const) {
    const response = await open(suffix);
    expect(await response.text()).toBe(text);
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(response.headers.get("Referrer-Policy")).toBe("same-origin");
    expect(response.headers.get("Cache-Control")).toContain("no-store");
  }
  vi.advanceTimersByTime(1000);
  expect((await open("")).status).toBe(404);
  expect((await open("--studio")).status).toBe(404);
});

it("withdraws one review and its Studio without closing a second review", async () => {
  await env.BUILDS.put(expiry(name), String(Date.now() + 60_000));
  await env.BUILDS.put(expiry(other), String(Date.now() + 60_000));
  expect(await (await open("")).text()).toBe("Tea shop");
  expect(await (await open("--studio")).text()).toBe("Tea Studio");
  await env.BUILDS.delete(expiry(name));
  expect(await (await open("", other)).text()).toBe("Coffee shop");
  expect(await (await open("--studio", other)).text()).toBe("Coffee Studio");
  expect((await open("")).status).toBe(404);
  expect((await open("--studio")).status).toBe(404);
});

it("opens preparation only to the preview's deployer and hides the test inbox from visitors", async () => {
  const { key, file } = await newDeployerKey(Date.now());
  const deploy = async (path: string, token?: string) =>
    visit(
      new Request<unknown, {}>(`https://${name}--studio.sites.example${path}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }),
      edge,
    );
  await env.BUILDS.put(`projects/school/${file}`, "");
  await env.BUILDS.put(`previews/${other}/${file}`, "");
  expect((await deploy("/deploy/prepare", key)).status).toBe(404);
  await env.BUILDS.put(`previews/${name}/${file}`, "");
  expect((await deploy("/deploy/prepare", key)).status).toBe(200);
  expect((await open("")).status).toBe(404);
  await env.BUILDS.put(expiry(name), String(Date.now() + 60_000));
  expect((await deploy("/simulation/emails?skip=0")).status).toBe(404);
  expect((await deploy("/simulation/emails?skip=0", key)).status).toBe(200);
  await env.BUILDS.delete(`previews/${name}/${file}`);
  expect((await deploy("/simulation/emails?skip=0", key)).status).toBe(404);
  expect((await open("--studio")).status).toBe(200);
});
