import { mediaUploadType, permitsModule, permitsTeam, type Session } from "@repo/permissions";
import { Grants } from "@repo/permissions/schema";
import { makeSignIn } from "@repo/sign-in";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { regexes } from "zod/mini";

import { directory } from "./directory.ts";
import { checkPassword } from "./throttle.ts";

interface StaffContext {
  readonly db: D1Database;
  readonly project: string;
  readonly secret: string;
  readonly trusted: boolean;
  readonly modules: readonly string[];
}

const email = Schema.Trim.check(Schema.isMaxLength(254), Schema.isPattern(regexes.email));
const password = Schema.String.check(Schema.isMinLength(12), Schema.isMaxLength(128));
const Bootstrap = Schema.Struct({ email });
const SignIn = Schema.Struct({ email, password });
const Accept = Schema.Struct({
  token: Schema.String.check(Schema.isUUID(4)),
  name: Schema.Trim.check(Schema.isMaxLength(128)),
  password,
});
const Invite = Schema.Struct({ email, permissions: Grants });
const Update = Schema.Struct({ permissions: Grants });

async function input<S extends Schema.ConstraintDecoder<unknown>>(request: Request, schema: S) {
  const decode = Schema.decodeOption(Schema.fromJsonString(schema), { onExcessProperty: "error" });
  return Option.getOrNull(decode(await request.text()));
}

function error(status: number) {
  return new Response(null, { status });
}

function issued(invite: { token: string } | null) {
  return invite ? Response.json(invite) : error(409);
}

function sameOrigin(request: Request, origin: string) {
  const source = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null && site !== "same-origin") return false;
  if (request.method === "GET") return source === null || source === origin;
  return source === origin;
}

async function route(request: Request, { db, project, secret, trusted, modules }: StaffContext) {
  const { method, headers } = request;
  const { pathname, origin } = new URL(request.url);
  const staff = directory(db, project, modules);
  if (trusted && method === "POST" && pathname === "/bootstrap") {
    const body = await input(request, Bootstrap);
    return body ? issued(await staff.bootstrap(body.email.toLowerCase())) : error(400);
  }
  if (trusted || headers.has("Authorization")) return error(401);
  if (!sameOrigin(request, origin)) return error(403);
  if (
    method !== "GET" &&
    !mediaUploadType(request) &&
    headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  ) {
    return error(415);
  }

  const identity = makeSignIn({ db, origin, secret });
  if (pathname === "/session" && method === "POST") {
    const body = await input(request, SignIn);
    if (!body) return error(400);
    const login = await checkPassword(db, secret, body.email, () => identity.signIn(body));
    if (login instanceof Response) return login;
    const session = await staff.session(login.user.id);
    return session ? Response.json(session, { headers: login.headers }) : error(403);
  }
  if (pathname === "/session" && method === "DELETE") {
    return new Response(null, { status: 204, headers: await identity.signOut(headers) });
  }
  if (pathname === "/invitations/accept" && method === "POST") {
    const body = await input(request, Accept);
    if (!body) return error(400);
    const pending = await staff.invitation(body.token);
    if (!pending) return error(410);
    const login = await checkPassword(db, secret, pending.email, () =>
      identity.accept({ email: pending.email, name: body.name, password: body.password }),
    );
    if (login instanceof Response) return login;
    const session = await staff.redeem(pending.id, login.user.id);
    return session ? Response.json(session, { headers: login.headers }) : error(410);
  }

  const user = await identity.getSession(headers);
  if (!user) return error(401);
  const session = await staff.session(user.id);
  if (!session) return error(401);
  if (pathname === "/session" && method === "GET") return Response.json(session);
  const { permissions } = session;
  if (permitsModule(request, permissions)) return session;
  if (!permitsTeam(permissions, [])) return error(403);
  if (pathname === "/team" && method === "GET") return Response.json(await staff.team());
  if (pathname === "/invitations" && method === "POST") {
    const body = await input(request, Invite);
    if (!body) return error(400);
    if (!permitsTeam(permissions, body.permissions)) return error(403);
    return issued(await staff.invite(session, body.email.toLowerCase(), body.permissions));
  }

  const [, resource, id, extra] = pathname.split("/");
  if (!id || extra !== undefined) return error(403);
  if (resource === "invitations" && method === "DELETE") {
    return (await staff.cancel(session, id)) ? new Response(null, { status: 204 }) : error(403);
  }
  if (resource === "team" && (method === "DELETE" || method === "PUT")) {
    const body = method === "PUT" ? await input(request, Update) : null;
    if (method === "PUT" && !body) return error(400);
    if (body && !permitsTeam(permissions, body.permissions)) return error(403);
    const changed = await staff.changeMember(session, id, body?.permissions ?? null);
    return changed ? new Response(null, { status: 204 }) : error(403);
  }
  return error(403);
}

export async function authorize(
  request: Request,
  context: StaffContext,
): Promise<Response | Session> {
  const result = await route(request, context);
  if (result instanceof Response) result.headers.set("Cache-Control", "no-store");
  return result;
}
