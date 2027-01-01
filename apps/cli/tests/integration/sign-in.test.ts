import { type SiteDefinition, siteFormat } from "@repo/definition";
import { expect, it } from "vitest";

import { localSite } from "../local-site.ts";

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
    jobs: [],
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
