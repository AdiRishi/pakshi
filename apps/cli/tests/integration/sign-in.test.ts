import { type SiteDefinition, siteFormat } from "@repo/definition";
import { expect, it } from "vitest";

import { localSite } from "../local-site.ts";
import { openFolder } from "../run-command.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "Harbour Choir",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  email: { from: "hello@harbourchoir.example" },
  accounts: { join: "invited", signInWith: ["email"], fields: {} },
  secrets: [],
  handlers: {
    events: [],
    jobs: [{ name: "reminders", cron: "0 9 * * *" }],
    actions: [],
    reports: [],
    workflows: [],
  },
};
it("opens a local sign-in link for an uninvited choir member after the server starts", async ({
  onTestFinished,
}) => {
  const {
    runtime,
    connect,
    folder: { pakshi },
  } = await localSite(onTestFinished, definition, () => ({ ok: null }));
  const signIn = () => pakshi("sign-in", "asha@example.com", "--local");
  expect(await signIn()).toMatchObject({ code: 1, stderr: expect.stringContaining("npm run dev") });
  await connect();
  const { code, stdout } = await signIn();
  expect(code).toBe(0);
  const [link = ""] = /http:\/\/localhost:3000\/\S+/u.exec(stdout) ?? [];
  const page = await runtime.ask(new Request(link));
  expect(await page.text()).toContain("asha@example.com");
});

it("reports a failed reminder and lets the operator retry it after fixing the site", async ({
  onTestFinished,
}) => {
  let configured = false;
  const sent: string[] = [];
  const {
    folder: { pakshi },
    connect,
  } = await localSite(onTestFinished, definition, ({ handler }) => {
    if (handler !== "job:reminders") return { failed: "Unexpected job" };
    if (!configured) return { failed: "Missing mail configuration" };
    sent.push("Choir on Tuesday");
    return { ok: null };
  });
  await connect();
  const run = (job: string) => pakshi("run-job", job, "--json");
  const unknown = await run("reminder");
  expect(unknown.code).toBe(1);
  expect(JSON.parse(unknown.stdout)).toMatchObject({
    error: { code: "JobFailed", message: expect.stringContaining("reminders") },
  });
  const failed = await run("reminders");
  expect(failed.code).toBe(1);
  expect(JSON.parse(failed.stdout)).toMatchObject({
    error: { code: "JobFailed", message: expect.stringContaining("Missing mail configuration") },
  });
  expect(sent).toEqual([]);
  configured = true;
  const retry = await run("reminders");
  expect(retry.code).toBe(0);
  expect(JSON.parse(retry.stdout)).toEqual({ name: "reminders" });
  expect(sent).toEqual(["Choir on Tuesday"]);
});

it("refuses to run a job on a server whose connection file was copied from another project", async ({
  onTestFinished,
}) => {
  const { folder, connect } = await localSite(onTestFinished, definition, () => ({ ok: null }));
  await connect();
  const copy = await openFolder(onTestFinished);
  await copy.write(".pakshi/runtime.json", await folder.read(".pakshi/runtime.json"));
  const result = await copy.pakshi("run-job", "reminders", "--json");
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toMatchObject({ error: { code: "NotRunning" } });
});
