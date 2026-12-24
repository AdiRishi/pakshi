import auth from "@pakshi/auth-runtime";
import email from "@pakshi/email-runtime";
import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { assert } from "vitest";

import Runtime, { install, SiteApi } from "../src/index.ts";
import { memoryQueue, setUp, siteClient } from "./client.ts";

install(auth);
install(email);

/** For the config of a site whose visitors sign in. */
export const accounts = [
  { id: "auth", runtime: "@pakshi/auth-runtime", options: {} },
  { id: "email", runtime: "@pakshi/email-runtime", options: {} },
];

export async function startWithVisitors(
  host: Omit<ConstructorParameters<typeof Runtime>[1], "JOBS"> & {
    SITE_ORIGIN: string;
    STAFF_TOKEN: string;
  },
) {
  const jobs = memoryQueue();
  const bindings = { ...host, JOBS: jobs.queue };
  function staff(path: string, body: string) {
    return new Request((bindings.STAFF_ORIGIN ?? "https://staff") + "/" + path, {
      method: "POST",
      body,
      headers: { Authorization: "Bearer " + bindings.STAFF_TOKEN },
    });
  }
  const context = createExecutionContext();
  const runtime = new Runtime(context, bindings);
  const site = siteClient(new SiteApi(context, bindings));
  await setUp(runtime, bindings);
  const origin = bindings.SITE_ORIGIN;
  function visit(path: string, body: Record<string, string>, cookie = "") {
    return site.authHandle(
      new Request(origin + "/__pakshi/auth/" + path, {
        method: "POST",
        headers: { origin, cookie, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }
  async function login(email: string) {
    const issued = await visit("email-otp/send-verification-otp", { email, type: "sign-in" });
    assert.equal(issued.status, 200);
    const inbox = await runtime.fetch(staff("api/email/testInbox", "null"));
    const messages = await inbox.json<{ to: string; text: string }[]>();
    const message = messages.findLast((entry) => entry.to === email);
    const otp = message?.text.match(/\d{6}/u)?.[0];
    assert(otp);
    const verified = await visit("sign-in/email-otp", { email, otp });
    assert.equal(verified.status, 200);
    const cookie = verified.headers.get("set-cookie")?.split(";")[0];
    assert(cookie);
    return cookie;
  }
  /** The connection of a Site Worker built for another release. */
  function connectTo(release: string) {
    const during = createExecutionContext();
    const props = { schema: release, release: "walks:" + release };
    return {
      site: siteClient(new SiteApi(Object.assign(during, { props }), bindings)),
      finished: () => waitOnExecutionContext(during),
    };
  }
  return { runtime, site, login, auth: visit, context, jobs, connectTo };
}
