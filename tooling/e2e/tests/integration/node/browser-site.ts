import {
  chromium,
  type Browser,
  type BrowserContextOptions,
  type Locator,
  type Route,
} from "@playwright/test";
import { aroundAll, type TestContext } from "vitest";

import { buildSite, openBuiltSite } from "./built-site";

/** Let the action run, but hold its reply until the visitor has edited the form. */
export async function submitSlowly(button: Locator) {
  const sent = Promise.withResolvers<Route>();
  await button.page().route("**/_serverFn/**", (route) => sent.resolve(route), { times: 1 });
  await button.click();
  const route = await sent.promise;
  const response = await route.fetch();
  return () => route.fulfill({ response });
}

export function browserSite(files: Readonly<Record<string, string>>) {
  let build: Awaited<ReturnType<typeof buildSite>>;
  let browser: Browser;

  aroundAll(async (runSuite) => {
    await using cleanup = new AsyncDisposableStack();
    build = await buildSite(files, "starter", (release) => cleanup.defer(release));
    browser = await chromium.launch();
    cleanup.defer(() => browser.close());
    await runSuite();
  }, 60_000);

  return async ({ onTestFinished }: TestContext, options?: BrowserContextOptions) => {
    const { address, runtime } = await openBuiltSite({ ...build, onCleanup: onTestFinished });
    async function newPage(settings?: BrowserContextOptions) {
      const context = await browser.newContext(settings);
      onTestFinished(() => context.close());
      return context.newPage();
    }
    return { address, runtime, page: await newPage(options), newPage };
  };
}
