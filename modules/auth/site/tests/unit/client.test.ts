import assert from "node:assert/strict";
import { test } from "node:test";

import { auth, SignInRequired } from "@pakshi/auth";
import { defineSite } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({ modules: { members: auth() } });
const user = { id: "member-1", name: "Jean", email: "jean@example.com" };
const session = "__Host-pakshi-site.session_token=verified";
const runtime: RuntimeBinding = {
  async invoke({ credentials }) {
    return credentials?.cookie === session ? user : null;
  },
  async request(module, request) {
    const signedIn = request.headers.get("Cookie") === session ? user : null;
    return Response.json({ module, user: signedIn }, { headers: { "Cache-Control": "private" } });
  },
};

await test("each request uses its own site session independently of the guest credential", async () => {
  const member = createClient(config, { PAKSHI: runtime }, { cookie: session, guest: "guest-1" });
  const guest = createClient(config, { PAKSHI: runtime }, { guest: "guest-1" });
  assert.deepEqual(await member.members.currentUser(), user);
  assert.equal(await guest.members.currentUser(), null);
  await assert.rejects(guest.members.requireUser(), SignInRequired);
  assert.deepEqual(await member.members.requireUser(), user);
});

await test("requireUser keeps a Runtime outage distinct from a missing session", async () => {
  const site = createClient(config, {
    PAKSHI: {
      ...runtime,
      async invoke() {
        throw new Error("Runtime unavailable");
      },
    },
  });
  await assert.rejects(site.members.requireUser(), /Runtime unavailable/);
});

await test("the session route uses the incoming request and retains the cache policy", async () => {
  const site = createClient(config, { PAKSHI: runtime });
  const request = new Request("https://walks.example/__pakshi/auth/session", {
    headers: { Cookie: session },
  });
  const response = await site.members.handle(request);
  assert.equal(response.headers.get("Cache-Control"), "private");
  assert.deepEqual(await response.json(), { module: "auth", user });
});
