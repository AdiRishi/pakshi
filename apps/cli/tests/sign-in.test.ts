import { type SiteDefinition, siteFormat } from "@repo/definition";
import { runtimeWorker, startLocalRuntime } from "@repo/local";
import { afterAll, expect, it } from "vitest";

import { openFolder } from "./run-command.ts";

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
const asked: string[] = [];
let answer: { readonly ok: null } | { readonly failed: string } = { ok: null };
const runtime = await startLocalRuntime({
  worker: await runtimeWorker(),
  address: "http://localhost:3000",
  site: async (request) => {
    asked.push(await request.text());
    return Response.json(answer);
  },
});
afterAll(() => runtime.stop());
await runtime.use(definition);

it("makes a link for the site that runs on this computer, also for somebody whom nobody invited", async () => {
  const { pakshi, write } = await openFolder();
  const signIn = () => pakshi("sign-in", "asha@example.com", "--local");
  expect((await signIn()).stderr).toContain("npm run dev");

  const key = await runtime.deployerKey();
  await write(".pakshi/runtime.json", JSON.stringify({ url: runtime.url, key }));
  const { stdout } = await signIn();
  const [link = ""] = /http:\/\/localhost:3000\/\S+/u.exec(stdout) ?? [];
  const page = await runtime.ask(new Request(link));
  expect(await page.text()).toContain("asha@example.com");
});

it("runs a job now, and says why it failed or which jobs there are", async () => {
  const { pakshi, write } = await openFolder();
  const key = await runtime.deployerKey();
  await write(".pakshi/runtime.json", JSON.stringify({ url: runtime.url, key }));

  expect(await pakshi("run-job", "reminders")).toMatchObject({ code: 0 });
  expect(asked).toEqual([expect.stringContaining('"job:reminders"')]);

  answer = { failed: "There is no key for the weather." };
  const failed = await pakshi("run-job", "reminders");
  expect(failed).toMatchObject({ code: 1 });
  expect(failed.stderr).toContain("There is no key for the weather.");

  expect((await pakshi("run-job", "reminder")).stderr).toContain("It has reminders.");
});
