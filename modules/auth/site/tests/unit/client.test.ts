import assert from "node:assert/strict";
import { test } from "node:test";

import { auth, SignInRequired, type AuthBinding } from "@pakshi/auth";
import { defineSite } from "pakshi";
import { createClient } from "pakshi/server";

const config = defineSite({ modules: { members: auth() } });
const user = { id: "member-1", name: "Jean", email: "jean@example.com" };
const session = "__Host-pakshi-site.session_token=verified";
const runtime: AuthBinding = {
  async authUser(cookie) {
    return cookie === session ? user : null;
  },
  async authHandle(request) {
    const user = await this.authUser(request.headers.get("Cookie") ?? undefined);
    return Response.json({ user }, { headers: { "Cache-Control": "private, no-store" } });
  },
};

await test("each request uses its own site session independently of the guest credential", async () => {
  const member = createClient(config, runtime, { cookie: session, guest: "guest-1" });
  const guest = createClient(config, runtime, { guest: "guest-1" });
  assert.deepEqual(await member.members.currentUser(), user);
  assert.equal(await guest.members.currentUser(), null);
  await assert.rejects(guest.members.requireUser(), SignInRequired);
  assert.deepEqual(await member.members.requireUser(), user);
});

await test("requireUser keeps a Runtime outage distinct from a missing session", async () => {
  const site = createClient(config, {
    ...runtime,
    async authUser() {
      throw new Error("Runtime unavailable");
    },
  });
  await assert.rejects(site.members.requireUser(), /Runtime unavailable/);
});

await test("the session route uses the incoming request and retains the cache policy", async () => {
  const site = createClient(config, runtime);
  const request = new Request("https://walks.example/__pakshi/auth/session", {
    headers: { Cookie: session },
  });
  const response = await site.members.handle(request);
  assert.equal(response.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(await response.json(), { user });
});
