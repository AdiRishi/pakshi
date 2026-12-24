import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { assert } from "vitest";

import Runtime, { SiteApi } from "../src/index.ts";
import { memoryQueue, siteClient } from "./client.ts";

export async function startWithVisitors(
  host: Omit<ConstructorParameters<typeof Runtime>[1], "JOBS"> & {
    SITE_ORIGIN: string;
    STAFF_TOKEN: string;
  },
) {
  const jobs = memoryQueue();
  const bindings = { ...host, JOBS: jobs.queue };
  function staff(path: string, method = "GET") {
    return new Request((bindings.STAFF_ORIGIN ?? "https://staff") + "/" + path, {
      method,
      headers: { Authorization: "Bearer " + bindings.STAFF_TOKEN },
    });
  }
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const site = siteClient(new SiteApi(context, bindings));
  const init = await runtime.fetch(staff("initialize", "POST"));
  assert.equal(init.status, 200);
  const origin = bindings.SITE_ORIGIN;
  function auth(path: string, body: Record<string, string>, cookie = "") {
    return site.authHandle(
      new Request(origin + "/__pakshi/auth/" + path, {
        method: "POST",
        headers: { origin, cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }
  async function login(email: string) {
    const issued = await auth("email-otp/send-verification-otp", { email, type: "sign-in" });
    assert.equal(issued.status, 200);
    const inbox = await runtime.fetch(staff("test-auth-inbox"));
    const { messages } = await inbox.json<{ messages: { email: string; text: string }[] }>();
    const message = messages.find((entry) => entry.email === email);
    const otp = message?.text.match(/\d{6}/u)?.[0];
    assert(otp);
    const verified = await auth("sign-in/email-otp", { email, otp });
    assert.equal(verified.status, 200);
    const cookie = verified.headers.get("set-cookie")?.split(";")[0];
    assert(cookie);
    return cookie;
  }
  /** The connection of a Site Worker built for another release. */
  function connectTo(release: string) {
    const visit = createExecutionContext();
    const props = { schema: release, release: "walks:" + release };
    return {
      site: siteClient(new SiteApi(Object.assign(visit, { props }), bindings)),
      finished: () => waitOnExecutionContext(visit),
    };
  }
  return { runtime, site, login, auth, context, jobs, connectTo };
}
