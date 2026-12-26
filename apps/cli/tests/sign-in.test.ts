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
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};
const runtime = await startLocalRuntime({
  worker: await runtimeWorker(),
  address: "http://localhost:3000",
  site: async () => Response.json({ ok: null }),
});
afterAll(() => runtime.stop());
await runtime.use(definition);

it("makes a link for the site that runs on this computer, for somebody who was invited", async () => {
  const { pakshi, write } = await openFolder();
  const signIn = () => pakshi("sign-in", "asha@example.com", "--local");
  expect((await signIn()).stderr).toContain("npm run dev");

  const key = await runtime.deployerKey();
  await write(".pakshi/runtime.json", JSON.stringify({ url: runtime.url, key }));
  expect((await signIn()).stderr).toContain("Add them in Studio under People");

  const input = { person: { email: "asha@example.com" }, invite: null };
  const call = {
    call: "accounts.add",
    input,
    visitor: null,
    extension: null,
    run: null,
    pressedBy: null,
    actor: "business",
  };
  await runtime.ask(
    new Request("https://runtime/call", { method: "POST", body: JSON.stringify(call) }),
  );
  const { stdout } = await signIn();
  const [link = ""] = /http:\/\/localhost:3000\/\S+/u.exec(stdout) ?? [];
  const page = await runtime.ask(new Request(link));
  expect(await page.text()).toContain("asha@example.com");
});
