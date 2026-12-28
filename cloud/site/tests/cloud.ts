import { hashOf, openCloudSite, type CloudSite } from "@repo/cloud-contract";
import { standIn } from "@repo/cloud-engine/testing";
import { bringAlong } from "@repo/cloud-projects/testing/bindings";
import { passOn } from "@repo/cloud-projects/testing/pass-on";
import { siteFormat } from "@repo/definition";
import { noAddedModules } from "@repo/definition/hosting";
import { env } from "cloudflare:workers";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { startTestSite, type TestVisitor } from "pakshi/testing";
import { afterAll, inject, onTestFinished, vi } from "vitest";
import { z } from "zod";

import { allowComputer } from "../src/command/logins";
import { listDeeds } from "../src/deeds/list";
import { describeDeed } from "../src/deeds/words";
import { tryRuntime } from "../src/installation/upgrades";
import { lookAndWriteDown } from "../src/installation/write-down";
import { openOffer } from "../src/pages/site";
import { readSites } from "../src/pages/sites";
import { begin } from "../src/people/beginning";
import { listRemoved } from "../src/people/list";
import { addToTeam } from "../src/people/members";
import { openAsAdministrator, openProjectFor, openTeamFor } from "../src/people/people";
import { removePerson } from "../src/people/removal";
import { foundIn, openPlatform } from "../src/platform";
import { addProject } from "../src/projects/projects";
import { bringBack, takeOffline } from "../src/projects/wanted";
import { site } from "../src/site";

const Answer = z.object({ page: z.string() });
type Page = "one" | "two" | "broken" | "shop";

const { address, domains, engine, secrets } = inject("cloud");
passOn({ to: address, domains });
// The console can advance days during a test. Preview deadlines use the same clock on both sides.
const currentTimeMillis = () => site.now().getTime();
const clock = Object.assign(Clock.Clock.defaultValue(), {
  currentTimeMillisUnsafe: currentTimeMillis,
  currentTimeMillis: Effect.sync(currentTimeMillis),
});
Object.assign(env, { ENGINE: standIn({ ...engine, clock }) });
keepLastTime();
skipPauses();

/**
 * Some jobs run every five minutes, and a test site does what is due after each step. So it starts right
 * after such a moment, or the job would sometimes do what a test looks for before it can look.
 */
const fiveMinutes = 300_000;
const now = new Date(Math.floor(Date.now() / fiveMinutes) * fiveMinutes + 1000);

export const local = await startTestSite(site, { secrets, now });
afterAll(() => local.stop());

// All test files share one account, and one of them publishes a version that doesn't work.
const operator = await local.visitor();
await operator.run(() =>
  site.system.data.runtimes.create({
    name: engine.version,
    storedAt: site.now(),
    releasedAt: site.now(),
    oldestFormat: siteFormat,
    newestFormat: siteFormat,
  }),
);

/**
 * All test files share one bucket, and each has a clock of its own. In the one object with the time of
 * the Cloud site, another file's time would look like a restore, or hide one.
 */
function keepLastTime() {
  const { fetch } = globalThis;
  let last: ArrayBuffer | null = null;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!request.url.endsWith("?key=cloud-site.json")) return fetch(request);
    const headers = { ETag: '"last"' };
    if (request.method === "PUT") {
      last = await request.arrayBuffer();
      return new Response(null, { headers });
    }
    return last ? new Response(last, { headers }) : new Response(null, { status: 404 });
  };
}

/**
 * On real Cloudflare, a deployment looks again and again until every server has the new release. The
 * pretend one has it at once, so nobody waits for the next look. What is longer than 5 seconds limits
 * something that hangs, and stays. `quickClock` in `cloud/projects/tests` does the same.
 */
function skipPauses() {
  const { setTimeout } = globalThis;
  vi.stubGlobal("setTimeout", (work: () => void, pause = 0) =>
    setTimeout(work, pause <= 5000 ? 0 : pause),
  );
}

/** Does something else right before the next request to an address with these letters. */
export function before(address: string, work: () => Promise<void>) {
  const { fetch } = globalThis;
  onTestFinished(() => {
    globalThis.fetch = fetch;
  });
  globalThis.fetch = async (input, init) => {
    if (decodeURIComponent(new Request(input).url).includes(address)) {
      globalThis.fetch = fetch;
      await work();
    }
    return fetch(input, init);
  };
}

/** A command on a computer, with a login or without one. */
export function commandOf(visitor: TestVisitor, token: string | null = null) {
  const open = openCloudSite(
    "https://site.test",
    token === null ? null : Redacted.make(token),
  ).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, (input, init) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      return visitor.fetch(`/${pathname.slice(1)}`, init);
    }),
  );
  /** Gives what the call answers, or throws what it was refused with. */
  return <A, E>(call: (cloud: CloudSite) => Effect.Effect<A, E>) =>
    Effect.runPromise(Effect.flatMap(open, call));
}

/** What happens outside of Pakshi Cloud, as `serve.ts` in `cloud/projects/tests` knows it. */
export const outside = (happens: {
  readonly records?: readonly { readonly name: string; readonly value: string }[];
  readonly hostnames?: "active" | "pending" | "renewing";
  readonly staff?: { readonly project: string; readonly emails: readonly string[] };
  readonly webhooks?: readonly { provider: string; account: string; url: string }[];
  readonly history?: Date;
}) => fetch(new URL("/outside", address), { method: "POST", body: JSON.stringify(happens) });

/** Lets the visitor's computer in, as `pakshi login` does, and gives its command. */
export async function login(visitor: TestVisitor, computer: string) {
  const secret = crypto.randomUUID();
  const code = await visitor.run(() => allowComputer({ request: hashOf(secret), computer }));
  const { token } = await commandOf(visitor)((cloud) =>
    cloud.login.finish({ payload: { secret, code } }),
  );
  return { token, ask: commandOf(visitor, token) };
}

/** The lead of a team of their own, with a project and the login of their command. */
export async function invite(name: string) {
  const visitor = await local.visitor({ email: `${name}@example.com`, name });
  const accountId = visitor.accountId ?? "";
  const { teamId, projectId } = await visitor.run(async () => {
    await site.system.accounts.update(accountId, { hasArrived: true });
    const { id: teamId } = await site.system.data.teams.create({ name: `Team of ${name}` });
    await site.system.data.memberships.create({ accountId, teamId, role: "lead" });
    const team = await openTeamFor(accountId, teamId, "lead");
    return { teamId, projectId: await addProject(team, `${name}-site`, "asia") };
  });
  const { token, ask } = await login(visitor, `${name}'s laptop`);
  const params = { project: `${name}-site` };
  const want = (build: string) =>
    ask((cloud) => cloud.project.deploy({ params, payload: { build } }));
  const openAs = () =>
    visitor.run(async () => openProjectFor({ id: accountId }, params.project, "lead"));
  return {
    visitor,
    accountId,
    teamId,
    projectId,
    token,
    params,
    ask,
    /** The project as they have it, for what the pages and the command call. */
    opened: openAs,
    /** What the operator sees. */
    record: () => visitor.run(async () => site.system.data.projects.get({ id: projectId })),
    status: () => ask((cloud) => cloud.project.status({ params })),
    upload: (page: Page) => upload(ask, params, page),
    want,
    /** What `pakshi deploy` does. The run has ended or waits when this returns. */
    async deploy(page: Page) {
      const build = await upload(ask, params, page);
      await want(build);
      await local.advance("0 minutes");
      return build;
    },
    /** Who works in its Studio from now on. */
    setStaff: (...emails: readonly string[]) =>
      outside({ staff: { project: params.project, emails } }),
    /** Whether somebody could still open its Studio. This takes them out. */
    async isOnStaff(email: string) {
      const project = { id: projectId, name: params.project };
      const asked = { accounts: [], emails: [email] };
      const { removed } = foundIn(await openPlatform().removePeople(project, asked));
      return removed.some((one) => one === email);
    },
    /** What a lead does on its page. */
    async takeOffline(why = "") {
      const project = await openAs();
      await visitor.run(() => takeOffline(project, why));
    },
    async bringBack() {
      const project = await openAs();
      await visitor.run(() => bringBack(project));
    },
    /** Writes down what visitors get, as an administrator does for a record that says something else. */
    keepLive: () => visitor.run(() => lookAndWriteDown({ id: projectId, name: params.project })),
    /** What visitors of the project read. */
    async page() {
      const response = await fetch(`https://${name}-site.sites.example/`);
      return response.ok ? Answer.parse(await response.json()).page : null;
    },
  };
}

export async function upload(
  ask: ReturnType<typeof commandOf>,
  params: { readonly project: string },
  page: string,
) {
  const packed = inject("builds")[page];
  if (!packed) throw new Error(`There is no build "${page}".`);
  const payload = { manifest: JSON.parse(packed.manifest) };
  const offer = () => ask((cloud) => cloud.project.offer({ params, payload }));
  const { build, ...first } = await offer();
  for (const hash of first.missing) {
    const bytes = Uint8Array.from(atob(packed.files[hash] ?? ""), (letter) => letter.charCodeAt(0));
    await ask((cloud) =>
      cloud.project.upload({ params: { ...params, build, hash }, payload: Stream.make(bytes) }),
    );
  }
  const { missing } = await offer();
  if (missing.length) throw new Error("The platform didn't get all files.");
  return build;
}

/** The names of the sites that somebody finds in the list. */
export const sitesOf = async (visitor: TestVisitor) => {
  const all = { isWaiting: false, search: null, team: null, state: null, cursor: null };
  const { items } = await visitor.run(() => readSites(all));
  return items.map(({ name }) => name);
};

export type Invited = Awaited<ReturnType<typeof invite>>;

export async function reviewOffer({ visitor }: Invited, { params }: Invited) {
  const name = params.project;
  const offer = await visitor.run(() => openOffer({ name }));
  if (!offer) throw new Error(`No offer for ${name}.`);
  return { name, offerId: offer.id };
}

/** Brings a version as another deployment of the engine does. Every build here has the format of today. */
export const publish = (
  { visitor }: Invited,
  version: string,
  accepts = { oldest: siteFormat, newest: siteFormat },
) =>
  visitor.run(async () => {
    const code = `export const shell = () => ({}); export class Runtime {} // ${version}`;
    const runtime = bringAlong({
      version,
      fingerprint: version,
      accepts,
      code: new TextEncoder().encode(code),
      added: noAddedModules,
      studio: [],
    });
    await standIn(engine, runtime).listRuntimes();
  });

export const openRuntime = async ({ visitor }: Invited, name: string) => {
  const runtime = await visitor.run(() => site.system.data.runtimes.get({ name }));
  if (!runtime) throw new Error(`The site doesn't know the Runtime ${name}.`);
  return runtime;
};

export const named = "ada@acme.example";

/** The first administrator, whom the installation names. */
export async function openInstallation() {
  const ada = await local.visitor();
  await ada.run(begin);
  const visitor = await local.visitor({ email: named });
  const id = visitor.accountId ?? "";
  const by = () => visitor.run(async () => openAsAdministrator({ id }));
  return {
    visitor,
    id,
    by,
    remove: async (person: string) => {
      const actor = await by();
      await visitor.run(() => removePerson(actor, person));
    },
    /** What the page says about somebody who was removed. */
    findRemoved: async (email: string) =>
      (await visitor.run(listRemoved)).people.find((one) => one.email === email),
    /** Who did what with a project, the newest first. */
    linesAbout: async ({ projectId }: Invited) => {
      const { items } = await visitor.run(() => listDeeds({ project: projectId }));
      return items.map((deed) => `${describeDeed(deed)} (${deed.by})`);
    },
  };
}

/** Tries a version of Pakshi on one project, as an administrator does. */
export async function startTrial(tea: Invited, version: string) {
  const { visitor, by } = await openInstallation();
  await publish(tea, version);
  await local.advance("2 minutes");
  const { id } = await openRuntime(tea, version);
  const actor = await by();
  await visitor.run(() => tryRuntime(actor, id, tea.params.project));
}

/** Gives an account another address on Pakshi's own page, with the code that goes there. */
export async function changeAddress(visitor: TestVisitor, email: string) {
  const origin = await visitor.run(async () => new URL(site.url("/")).origin);
  const post = (path: `/${string}`, body: Record<string, string>) =>
    visitor.fetch(path, {
      method: "POST",
      body: new URLSearchParams(body),
      headers: { Origin: origin },
    });
  await post("/pakshi/account/email", { email });
  await local.advance("0 minutes");
  const sent = (await local.emails()).findLast(({ to }) => to === email);
  const code = /\d{4} \d{4}/u.exec(sent?.text ?? "")?.[0] ?? "";
  await post("/pakshi/account/email/code", { email, code });
}

/** Puts somebody new into the team of somebody else, and connects their computer. */
export async function join(
  { visitor, accountId, teamId }: Invited,
  email: string,
  role: "developer" | "lead",
) {
  const newcomer = await local.visitor({ email });
  await visitor.run(async () => {
    const team = await openTeamFor(accountId, teamId, "lead");
    await addToTeam(team, team, email, role);
  });
  return {
    visitor: newcomer,
    id: newcomer.accountId ?? "",
    ...(await login(newcomer, "a laptop")),
  };
}
