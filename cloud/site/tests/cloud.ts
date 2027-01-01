import {
  commitMessageOf,
  type SitePermission,
  sitePermissions,
  hashOf,
  openCloudSite,
  type CloudSite,
} from "@repo/cloud-contract";
import { standIn } from "@repo/cloud-engine/testing";
import { bringAlong } from "@repo/cloud-projects/testing/bindings";
import { passOn } from "@repo/cloud-projects/testing/pass-on";
import { siteFormat } from "@repo/definition";
import { noAddedModules } from "@repo/definition/hosting";
import { env } from "cloudflare:workers";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { startTestSite, type TestVisitor } from "pakshi/testing";
import { serve, type SiteBindings } from "pakshi/worker";
import { afterAll, afterEach, assert, expect, inject, onTestFinished, vi } from "vitest";
import { z } from "zod";

import { sendCode } from "../src/blocks/sign-in-actions";
import { allowComputer } from "../src/command/logins";
import { findNewRuntimes } from "../src/installation/runtimes";
import { giveRuntime, tryRuntime } from "../src/installation/upgrades";
import { lookAndWriteDown } from "../src/installation/write-down";
import { openDoor } from "../src/pages/frame";
import {
  saveSitePermissions,
  openSiteGrants,
  addMember,
  openOrganization,
  respond,
  takeOut,
} from "../src/pages/people";
import { openOffer, readReleases, readSiteDeeds } from "../src/pages/site";
import { openSites, readSites } from "../src/pages/sites";
import { begin } from "../src/people/beginning";
import { listRemoved } from "../src/people/list";
import { addOrganization } from "../src/people/organizations";
import { openAsAdministrator, openProjectFor, openOrganizationFor } from "../src/people/people";
import { removePerson } from "../src/people/removal";
import { foundIn, openPlatform } from "../src/platform";
import { findOwnership } from "../src/projects/ownership";
import { addProject } from "../src/projects/projects";
import { bringBack, start, takeOffline } from "../src/projects/wanted";
import { site } from "../src/site";
import type { Cloud } from "./fake-cloud";

const Answer = z.object({ page: z.string() });
type Page = "mail" | "one" | "two" | "broken" | "shop" | "weather";

export const account = new URL(crypto.randomUUID(), inject("accounts"));
const response = await fetch(account, { method: "POST" });
export const cloud: Cloud = await response.json();
afterAll(async () => {
  await fetch(account, { method: "DELETE" });
});
const { address, domains, engine, secrets } = cloud;
passOn({ to: address, domains });
// A poll can stop on elapsed time alone. The engine must see each skipped wait until the console catches up.
let polledUntil = 0;
afterEach(() => {
  polledUntil = 0;
});
const currentTimeMillis = () => Math.max(site.now().getTime(), polledUntil);
const clock = Clock.Clock.defaultValue();
const sleep = clock.sleep.bind(clock);
Object.assign(clock, {
  sleep: (pause: Duration.Duration) => {
    const delay = Duration.toMillis(pause);
    if (delay > 5000) return sleep(pause);
    return Effect.sync(() => {
      polledUntil = currentTimeMillis() + delay;
    });
  },
  currentTimeMillisUnsafe: currentTimeMillis,
  currentTimeMillis: Effect.sync(currentTimeMillis),
});
Object.assign(env, { ENGINE: standIn({ ...engine, clock }) });

/**
 * Some jobs run every five minutes, and a test site does what is due after each step. So it starts right
 * after such a moment, or the job would sometimes do what a test looks for before it can look.
 */
const fiveMinutes = 300_000;
const now = new Date(Math.floor(Date.now() / fiveMinutes) * fiveMinutes + 1000);

export const local = await startTestSite(site, { secrets, now });
afterAll(() => local.stop());
const operator = await local.visitor();
await operator.run(findNewRuntimes);

/** Replace a provider response until recovery or the end of the test, even after a failure. */
export function intercept(
  answer: (request: Request) => Response | undefined | Promise<Response | undefined>,
) {
  const send = globalThis.fetch;
  const restore = () => {
    globalThis.fetch = send;
  };
  onTestFinished(restore);
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    return (await answer(request)) ?? send(request);
  };
  return restore;
}

/** Does something else right before the next request to an address with these letters. */
export function before(address: string, work: () => Promise<void>) {
  const restore = intercept(async ({ url }) => {
    if (decodeURIComponent(url).includes(address)) {
      restore();
      await work();
    }
    return undefined;
  });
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
  readonly webhooks?: {
    readonly project: string;
    readonly entries: readonly { provider: string; account: string; url: string }[];
  };
  readonly history?: Date;
}) => fetch(new URL("/outside", address), { method: "POST", body: JSON.stringify(happens) });

export async function signInCode(visitor: TestVisitor, email: string) {
  const form = new FormData();
  form.set("email", email);
  form.set("pakshi.turnstile", "local-email_code");
  // SAFETY: The Worker supplies the server action behind this public type.
  expect(await visitor.run(() => serve(sendCode as never, form))).toMatchObject({
    answer: { ok: true },
  });
  const sent = (await local.emails()).findLast(({ to }) => to === email);
  return sent?.text.match(/\d{4} \d{4}/u)?.[0];
}

/** Lets the visitor's computer in, as `pakshi login` does, and gives its command. */
export async function login(visitor: TestVisitor, computer: string) {
  const secret = crypto.randomUUID();
  const code = await visitor.run(() => allowComputer({ request: hashOf(secret), computer }));
  const { token } = await commandOf(visitor)((cloud) =>
    cloud.login.finish({ payload: { secret, code } }),
  );
  return { token, ask: commandOf(visitor, token) };
}

/** The owner of an organization of their own, with a project and the login of their command. */
export async function invite(
  name: string,
  permissions: readonly SitePermission[] = sitePermissions,
) {
  const { visitor: ada, id } = await openInstallation();
  const organizationId = await ada.run(() =>
    addOrganization({ id, email: named }, `Organization of ${name}`),
  );
  const email = `${name}@example.com`;
  const visitor = await local.visitor({ email, name });
  expect(
    await ada.run(() => addMember({ organization: organizationId, email, role: "owner" })),
  ).toMatchObject({ ok: true });
  const accountId = visitor.accountId ?? "";
  await visitor.run(() => openDoor());
  await accept(visitor, organizationId);
  const { members } = await ada.run(() => openOrganization({ id: organizationId }));
  const creator = members.find((member) => member.accountId === id);
  expect.assert(creator);
  expect(
    await ada.run(() => takeOut({ organization: organizationId, id: creator.id })),
  ).toMatchObject({ ok: true });
  const projectId = await visitor.run(async () => {
    const organization = await openOrganizationFor(accountId, organizationId, "owner");
    return addProject(organization, `${name}-site`, "asia");
  });
  await give(visitor, `${name}-site`, permissions);
  const { token, ask } = await login(visitor, `${name}'s laptop`);
  const params = { project: `${name}-site` };
  const origin = await visitor.run(async () => new URL(site.url("/")).origin);
  const commits = new Map<string, string>();
  intercept(({ url }) => {
    const { pathname, searchParams } = new URL(url);
    if (!pathname.includes(`/repos/${projectId}/`)) return;
    const hash = pathname.split("/").at(-1) ?? "";
    const build = commits.get(hash);
    if (pathname.endsWith(`/commit/${hash}`) && build)
      return Response.json({ success: true, result: { hash, message: commitMessageOf(build) } });
    if (
      pathname.endsWith("/file") &&
      searchParams.get("path") === "pakshi.json" &&
      commits.has(searchParams.get("ref") ?? "")
    )
      return Response.json({ origin, cloud: params.project });
  });
  const saved = (build: string, commit = hashOf(build).slice(0, 40)) => {
    commits.set(commit, build);
    return { build, commit };
  };
  const want = (build: string) =>
    ask((cloud) => cloud.project.deploy({ params, payload: saved(build) }));
  const openAs = (permission: SitePermission = "site.availability") =>
    visitor.run(async () => openProjectFor({ id: accountId }, params.project, permission));
  return {
    visitor,
    accountId,
    organizationId,
    projectId,
    token,
    params,
    ask,
    /** The project as they have it, for what the pages and the command call. */
    opened: openAs,
    /** What the operator sees. */
    record: () => visitor.run(async () => site.system.data.projects.get({ id: projectId })),
    assignment: (when: Parameters<typeof findOwnership>[1]) =>
      operator.run(() => findOwnership(projectId, when)),
    status: () => ask((cloud) => cloud.project.status({ params })),
    upload: (page: Page) => upload(ask, params, page),
    saved,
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
    /** What an owner does on its page. */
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
  const all = { isWaiting: false, search: null, organization: null, state: null, cursor: null };
  const { items } = await visitor.run(() => readSites(all));
  return items.map(({ name }) => name);
};

export type Invited = Awaited<ReturnType<typeof invite>>;

export const activity = async ({ visitor, params }: Invited) =>
  (await visitor.run(() => readSiteDeeds({ name: params.project }))).items;

export async function showBuild(
  { ask, params, upload, saved }: Invited,
  page: Page,
  commit?: string,
) {
  const payload = saved(await upload(page), commit);
  return ask((cloud) => cloud.project.preview({ params, payload }));
}

/** The settings that a deployed site or a preview can read in its own environment. */
export async function readSecrets(address: string) {
  const answer = await fetch(address);
  return z.object({ secrets: z.record(z.string(), z.string()) }).parse(await answer.json()).secrets;
}

export function loseStart(afterAcceptance?: () => Promise<void>) {
  const { WORKFLOWS }: typeof env & Pick<SiteBindings, "WORKFLOWS"> = env;
  assert.isDefined(WORKFLOWS);
  const accept = WORKFLOWS.createBatch.bind(WORKFLOWS);
  const start = vi.spyOn(WORKFLOWS, "createBatch").mockImplementationOnce(async (options) => {
    if (afterAcceptance) {
      const result = await accept(options);
      if (result.errors.length) return result;
      await afterAcceptance();
    }
    throw new Error("No reply");
  });
  onTestFinished(() => start.mockRestore());
}

/** Three hundred rollbacks span more than one page of the release iterator. */
export async function repeatLastPair({ visitor, projectId }: Invited, latest: number) {
  await visitor.run(async () => {
    const { releases } = site.system.data;
    const first = await releases.get({ projectId, number: latest - 1 });
    const second = await releases.get({ projectId, number: latest });
    expect.assert(first && second);
    for (const start of [latest, latest + 100, latest + 200]) {
      await site.system.batch((data) => {
        for (let offset = 1; offset <= 100; offset++) {
          const number = start + offset;
          const { buildId } = offset % 2 ? first : second;
          data.releases.create({ projectId, buildId, number, at: site.now(), backTo: number - 2 });
        }
      });
    }
  });
}

export async function firstRelease({ visitor, params }: Invited) {
  const page = (cursor: string | null) =>
    visitor.run(() => readReleases({ name: params.project, cursor }));
  let earliest = await page(null);
  while (earliest.nextCursor) earliest = await page(earliest.nextCursor);
  return earliest.items.at(-1);
}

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
      enforcesStaffScope: false,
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
    /** The daily comparison checks the platform even for sites taken offline by earlier tests. */
    resetRollout: async () => {
      const own = await visitor.run(async () => {
        const { projects, runtimes } = site.system.data;
        for (const { id } of await projects.all({ where: { takenOffline: false } }))
          await start(id, { takenOffline: true, trouble: null });
        return runtimes.get({ name: cloud.engine.version });
      });
      expect.assert(own);
      const actor = await by();
      await visitor.run(() => giveRuntime(actor, own.id));
    },
    remove: async (person: string) => {
      const actor = await by();
      await visitor.run(() => removePerson(actor, person));
    },
    /** What the page says about somebody who was removed. */
    findRemoved: async (email: string) =>
      (await visitor.run(listRemoved)).people.find((one) => one.email === email),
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

/** Puts somebody new into the organization of somebody else, and connects their computer. */
export async function join(
  { visitor, organizationId, params }: Invited,
  email: string,
  role: "member" | "owner",
  permissions: readonly SitePermission[] = [],
) {
  const newcomer = await local.visitor({ email });
  await newcomer.run(() => openDoor());
  expect(
    await visitor.run(() => addMember({ organization: organizationId, email, role })),
  ).toMatchObject({ ok: true });
  await accept(newcomer, organizationId);
  await give(newcomer, params.project, permissions);
  return {
    visitor: newcomer,
    id: newcomer.accountId ?? "",
    ...(await login(newcomer, "a laptop")),
  };
}

export async function accept(visitor: TestVisitor, organizationId: string) {
  const { invitations } = await visitor.run(() => openSites());
  const invitation = invitations.find((one) => one.organizationId === organizationId);
  expect.assert(invitation);
  expect(await visitor.run(() => respond({ id: invitation.id, choice: "accept" }))).toMatchObject({
    ok: true,
  });
}

/** Seed a fixture in one batch. Authorization tests grant through the console instead. */
export async function give(
  visitor: TestVisitor,
  name: string,
  permissions: readonly SitePermission[],
) {
  if (!permissions.length) return;
  await visitor.run(async () => {
    const project = await site.system.data.projects.get({ name });
    expect.assert(project);
    const member = await site.system.data.memberships.get({
      accountId: visitor.accountId ?? "",
      organizationId: project.organizationId,
    });
    expect.assert(member);
    await site.system.batch((data) => {
      for (const permission of permissions)
        data.siteGrants.create({
          membershipId: member.id,
          projectId: project.id,
          ownership: project.ownership,
          permission,
        });
    });
  });
}

export async function grant(
  { visitor, organizationId: id, params }: Invited,
  account: string,
  permission: SitePermission,
  name = params.project,
) {
  const { members } = await visitor.run(() => openOrganization({ id }));
  const member = members.find(({ accountId }) => accountId === account);
  expect.assert(member);
  const open = () => visitor.run(() => openSiteGrants({ name }));
  const { projectId, ownership } = await open();
  const target = { projectId, ownership, membershipId: member.id };
  expect(
    await visitor.run(() => saveSitePermissions({ ...target, changes: [{ permission }] })),
  ).toMatchObject({ ok: true });
  const issued = (await open()).grants.find(
    (one) => one.permission === permission && one.membershipId === member.id,
  );
  expect.assert(issued);
  return async () => {
    expect(
      await visitor.run(() =>
        saveSitePermissions({ ...target, changes: [{ permission, grantId: issued.id }] }),
      ),
    ).toMatchObject({ ok: true });
  };
}
