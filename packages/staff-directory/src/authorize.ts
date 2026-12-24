import {
  isModuleOperation,
  permitsTeam,
  requestGrants,
  type Accounts,
  type Session,
} from "@repo/permissions";
import { Grants } from "@repo/permissions/schema";
import { makeSignIn, passwordRecovery } from "@repo/sign-in";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { regexes } from "zod/mini";

import { directory, type SiteAccess } from "./directory.ts";
import { Locale, resetMessage, type Message } from "./recovery.ts";
import { checkPassword, clearAttempts, limitLinks } from "./throttle.ts";

/** How a site sends reset links itself. */
export interface Recovery {
  readonly send: (message: Message) => Promise<void>;
  readonly waitUntil: (work: Promise<unknown>) => void;
}

interface StaffContext {
  readonly db: D1Database;
  readonly project: string;
  readonly secret: string;
  readonly trusted: boolean;
  readonly site: () => Promise<SiteAccess>;
  /** Missing if the site can't send email. */
  readonly recovery?: Recovery | undefined;
  /**
   * Only Pakshi Cloud has this, because it keeps the accounts of all its projects. Somebody who
   * accepts an invitation is `joining`.
   */
  readonly hasAccess?: ((account: string, joining?: boolean) => Promise<boolean>) | undefined;
}

const email = Schema.Trim.check(Schema.isMaxLength(254), Schema.isPattern(regexes.email));
const password = Schema.String.check(Schema.isMinLength(12), Schema.isMaxLength(128));
const Target = Schema.Struct({ email });
const SignIn = Schema.Struct({ email, password });
const Reset = Schema.Struct({
  email,
  password,
  token: Schema.NonEmptyString.check(Schema.isMaxLength(128)),
});
const Accept = Schema.Struct({
  token: Schema.String.check(Schema.isUUID(4)),
  name: Schema.Trim.check(Schema.isMaxLength(128)),
  password,
});
const LinkRequest = Schema.Struct({ email, locale: Locale });
// Better Auth throws an error for a longer one.
const knownPassword = Schema.String.check(Schema.isMaxLength(128));
const NewPassword = Schema.Struct({ current: knownPassword, password });
const HandOver = Schema.Struct({ password: knownPassword });
const Invite = Schema.Struct({ email, permissions: Grants });
const Update = Schema.Struct({ permissions: Grants });

async function input<S extends Schema.ConstraintDecoder<unknown>>(request: Request, schema: S) {
  const decode = Schema.decodeOption(Schema.fromJsonString(schema), { onExcessProperty: "error" });
  return Option.getOrNull(decode(await request.text()));
}

function error(status: number) {
  return new Response(null, { status });
}

function issued(link: { token: string } | null) {
  return link ? Response.json(link) : error(409);
}

export function isOperatorLink(path: string) {
  return path === "/bootstrap" || path === "/password-resets";
}

/** Sessions list what the site's modules offer, and invitations grant it. */
function needsSiteAccess({ method }: Pick<Request, "method">, path: string) {
  return method !== "DELETE" && /^\/(?:session|invitations|team)(?:\/|$)/u.test(path);
}

/** Answers for an unknown address as it does for a member, and as fast. */
async function sendLink(
  { db, project, secret, recovery }: StaffContext,
  origin: string,
  { email: address, locale }: typeof LinkRequest.Type,
) {
  if (!recovery) return error(409);
  const refused = await limitLinks(db, secret, address);
  if (refused) return refused;
  const work = async () => {
    const member = await directory(db, project).findMember(address);
    const link = member && (await passwordRecovery({ db, origin, secret }, member).issue());
    if (link) await recovery.send(resetMessage(locale, member.email, origin, link.token));
  };
  recovery.waitUntil(
    work().catch((cause: Error) => console.error(`A reset link was not sent. ${cause.message}`)),
  );
  return new Response(null, { status: 204 });
}

export function sameOrigin(request: Request, origin: string) {
  const source = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null && site !== "same-origin") return false;
  if (request.method === "GET") return source === null || source === origin;
  return source === origin;
}

async function route(request: Request, context: StaffContext) {
  const { db, project, secret, trusted, site, hasAccess } = context;
  const { method, headers } = request;
  const { pathname, origin } = new URL(request.url);
  const staff = directory(
    db,
    project,
    needsSiteAccess(request, pathname) ? await site() : undefined,
  );
  const settings = { db, origin, secret };
  if (trusted && method === "POST" && isOperatorLink(pathname)) {
    const body = await input(request, Target);
    if (!body) return error(400);
    if (pathname === "/bootstrap") return issued(await staff.bootstrap(body.email.toLowerCase()));
    const member = await staff.findMember(body.email);
    return member ? issued(await passwordRecovery(settings, member).issue()) : error(404);
  }
  if (trusted || headers.has("Authorization")) return error(401);
  if (!sameOrigin(request, origin)) return error(403);
  if (
    method !== "GET" &&
    !isModuleOperation(request) &&
    headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  ) {
    return error(415);
  }

  if (pathname === "/accounts" && method === "GET")
    return Response.json({
      host: hasAccess ? "cloud" : "site",
      recovery: context.recovery !== undefined,
    } satisfies Accounts);
  if (pathname === "/password-resets/request" && method === "POST") {
    const body = await input(request, LinkRequest);
    return body ? sendLink(context, origin, body) : error(400);
  }
  if (pathname === "/password-resets/complete" && method === "POST") {
    const body = await input(request, Reset);
    if (!body) return error(400);
    const member = await staff.findMember(body.email);
    if (!member || !(await passwordRecovery(settings, member).reset(body.token, body.password))) {
      return error(410);
    }
    await clearAttempts(db, secret, member.email);
    return new Response(null, { status: 204 });
  }

  const identity = makeSignIn(settings);
  if (pathname === "/session" && method === "POST") {
    const body = await input(request, SignIn);
    if (!body) return error(400);
    const login = await checkPassword(db, secret, body.email, () => identity.signIn(body));
    if (login instanceof Response) return login;
    if (hasAccess && !(await hasAccess(login.user.id))) return error(403);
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
    if (hasAccess && !(await hasAccess(login.user.id, true))) return error(403);
    const session = await staff.redeem(pending.id, login.user.id);
    return session ? Response.json(session, { headers: login.headers }) : error(410);
  }

  const user = await identity.getSession(headers);
  if (!user) return error(401);
  if (hasAccess && !(await hasAccess(user.id))) return error(403);
  const session = await staff.session(user.id);
  if (!session) return error(401);
  if (pathname === "/session" && method === "GET") return Response.json(session);
  if (pathname === "/password" && method === "PUT") {
    const body = await input(request, NewPassword);
    if (!body) return error(400);
    const changed = await checkPassword(db, secret, user.email, () =>
      identity.changePassword(headers, body.current, body.password),
    );
    if (changed instanceof Response) return changed;
    return new Response(null, { status: 204, headers: changed.headers });
  }
  const { permissions } = session;
  if (requestGrants(request, permissions)) return session;
  if (!permitsTeam(permissions, [])) return error(403);
  if (pathname === "/team" && method === "GET") return Response.json(await staff.team());
  if (pathname === "/invitations" && method === "POST") {
    const body = await input(request, Invite);
    if (!body) return error(400);
    if (!permitsTeam(permissions, body.permissions)) return error(403);
    return issued(await staff.invite(session, body.email.toLowerCase(), body.permissions));
  }

  const [, resource, id, extra, more] = pathname.split("/");
  if (resource === "team" && id && extra === "owner" && more === undefined && method === "PUT") {
    if (!session.owner) return error(403);
    // There, a Studio belongs to an admin of its project.
    if (hasAccess) return error(409);
    const body = await input(request, HandOver);
    if (!body) return error(400);
    const confirmed = await checkPassword(db, secret, user.email, () =>
      identity.confirmPassword(headers, body.password),
    );
    if (confirmed instanceof Response) return confirmed;
    return (await staff.handOver(session, id)) ? new Response(null, { status: 204 }) : error(404);
  }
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
