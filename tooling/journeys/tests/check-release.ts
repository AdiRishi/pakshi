import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { chromium, expect, request, type Page } from "@playwright/test";
import { SubmitInput } from "@repo/forms-contract";
import * as Schema from "effect/Schema";

import {
  answers,
  fillEnquiry,
  inbox,
  openEnquiry,
  preference,
  publishPreference,
  readReceipt,
  send,
} from "./group-enquiry.ts";
import { authenticatedResponse } from "./http.ts";

const readTarget = Schema.decodeUnknownSync(
  Schema.Struct({
    PAKSHI_SITE_URL: Schema.NonEmptyString,
    PAKSHI_STAFF_URL: Schema.NonEmptyString,
    PAKSHI_STAFF_HEADER_FILE: Schema.NonEmptyString,
    PAKSHI_ACCESS_FILE: Schema.optional(Schema.NonEmptyString),
  }),
);

async function browserFiles(page: Page) {
  const origin = new URL(page.url()).origin;
  const urls = new Set<string>();
  for (const resource of await page.requests()) {
    const url = new URL(resource.url());
    if (url.origin !== origin) continue;
    if (["script", "stylesheet", "image", "font"].includes(resource.resourceType())) {
      urls.add(url.href);
    }
  }
  const files = [...urls].sort();
  expect(files.some((url) => new URL(url).pathname.endsWith(".js"))).toBe(true);
  return files;
}

async function download(page: Page, files: string[]) {
  return page.evaluate(
    (urls) =>
      Promise.all(
        urls.map(async (url) => {
          const response = await fetch(url, { cache: "no-store", redirect: "error" });
          if (!response.ok) throw new Error(`${url} returned ${response.status}`);
          const hash = await crypto.subtle.digest("SHA-256", await response.arrayBuffer());
          return { url, digest: new Uint8Array(hash).toHex() };
        }),
      ),
    files,
  );
}

interface ReleaseCheck {
  env?: NodeJS.ProcessEnv;
  runId: string;
  deploy: () => Promise<void>;
  rollback: () => Promise<void>;
}

export async function checkRelease({ env = process.env, runId, deploy, rollback }: ReleaseCheck) {
  const target = readTarget(env);
  const site = new URL(target.PAKSHI_SITE_URL);
  const staffURL = new URL(target.PAKSHI_STAFF_URL);
  if (!staffURL.pathname.endsWith("/")) staffURL.pathname += "/";
  const header = await readFile(target.PAKSHI_STAFF_HEADER_FILE, "utf8");
  await using staff = await request.newContext({
    baseURL: staffURL.href,
    extraHTTPHeaders: { Authorization: header.replace(/^Authorization:\s*/iu, "").trim() },
    maxRedirects: 0,
  });
  await using browser = await chromium.launch();
  await using visitor = await browser.newContext({ baseURL: site.href });
  if (target.PAKSHI_ACCESS_FILE) {
    const access = await readFile(target.PAKSHI_ACCESS_FILE, "utf8");
    const response = await authenticatedResponse(
      visitor.request.post("/__pakshi/access", {
        headers: { "X-Pakshi-Access": access.replace(/^X-Pakshi-Access:\s*/iu, "").trim() },
        maxRedirects: 0,
      }),
    );
    expect(response.status()).toBe(204);
  }

  const { revision } = await publishPreference(staff);
  const marker = createHash("sha256").update(runId).digest("hex").slice(0, 12);
  const label = createHash("sha256").update(site.href).digest("hex").slice(0, 12);

  async function prepare(phase: string) {
    const page = await visitor.newPage();
    const email = `${marker}-${phase}-${label}@example.com`;
    await fillEnquiry(page, site.href, email);
    await page.getByLabel(preference.label).selectOption("Morning");
    const idempotencyKey = `${runId}-${phase}`;
    await page.route(new URL("/api/group-enquiry", site).href, async (route) => {
      const input = Schema.decodeUnknownSync(SubmitInput)(route.request().postDataJSON());
      await route.continue({ postData: JSON.stringify({ ...input, idempotencyKey }) });
    });

    async function submit() {
      await send(page);
      const receipt = await readReceipt(page);
      const expected = { receipt, revision, answers: { ...answers, email, timeOfDay: "Morning" } };
      expect(await openEnquiry(staff, receipt)).toMatchObject(expected);
      return expected;
    }

    return { page, submit };
  }

  async function holdOpen(phase: string) {
    const { page, submit } = await prepare(phase);
    const files = await browserFiles(page);
    const original = await download(page, files);
    async function submitAfterSwitch() {
      expect(await download(page, files)).toEqual(original);
      // Keep the old application running while its loader reads from the new deployment.
      const [response] = await Promise.all([
        page.waitForResponse("**/_serverFn/**", { timeout: 15_000 }),
        page.evaluate("window.__TSR_ROUTER__.invalidate()"),
      ]);
      expect(response.status()).toBe(200);
      return submit();
    }
    return { files, submitAfterSwitch };
  }

  const first = await prepare("before");
  const before = await first.submit();
  const older = await holdOpen("rollout");
  async function checkDeployment() {
    const newer = await holdOpen("rollback");
    expect(newer.files).not.toEqual(older.files);
    const rollout = await older.submitAfterSwitch();
    const current = await prepare("deployed");
    const deployed = await current.submit();
    return { newer, rollout, deployed };
  }

  await deploy();
  const { newer, rollout, deployed } = await checkDeployment().finally(rollback);
  const restored = await prepare("restored");
  expect(await browserFiles(restored.page)).toEqual(older.files);
  const rollbackPage = await newer.submitAfterSwitch();
  const after = await restored.submit();
  const submissions = [before, rollout, deployed, rollbackPage, after];
  const entries = (await inbox(staff)).filter((entry) =>
    String(entry.answers.email).startsWith(`${marker}-`),
  );
  expect(entries).toHaveLength(submissions.length);
  for (const expected of submissions) {
    expect(entries.find(({ receipt }) => receipt === expected.receipt)).toMatchObject(expected);
    expect(await openEnquiry(staff, expected.receipt)).toMatchObject(expected);
  }
  return submissions;
}
