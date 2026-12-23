import { auth, type SiteUser } from "@pakshi/auth";
import { defineSite, type Client } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({ modules: { members: auth() } });

export async function profile(binding: RuntimeBinding<typeof config>, request: Request) {
  const site: Client<typeof config> = createClient(config, binding, {
    cookie: request.headers.get("Cookie") ?? undefined,
  });
  const user: SiteUser = await site.members.requireUser();
  return user.email;
}

export async function rejectInvalidCalls(site: Client<typeof config>) {
  // @ts-expect-error The site uses the members alias.
  await site.auth.currentUser();
  // @ts-expect-error Staff access belongs to the staff API.
  await site.members.requireStaff();
  // @ts-expect-error Only requireUser guarantees a signed-in user.
  const user: SiteUser = await site.members.currentUser();
  // @ts-expect-error The site never receives a session token on the user.
  return user.token;
}
