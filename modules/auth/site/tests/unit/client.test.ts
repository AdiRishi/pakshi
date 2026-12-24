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
  request: async () => new Response(null, { status: 404 }),
};

await test("requireUser gives the signed-in visitor and refuses everyone else", async () => {
  const member = createClient(config, { PAKSHI: runtime }, { cookie: session, guest: "guest-1" });
  const guest = createClient(config, { PAKSHI: runtime }, { guest: "guest-1" });
  assert.deepEqual(await member.members.requireUser(), user);
  await assert.rejects(guest.members.requireUser(), SignInRequired);
});
