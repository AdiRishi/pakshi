import { hashOf, openCloudSite, type CloudSite } from "@repo/cloud-contract";
import { passOn } from "@repo/cloud-projects/testing/pass-on";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Redacted from "effect/Redacted";
import { startTestSite, type TestVisitor } from "pakshi/testing";
import { afterAll, inject } from "vitest";
import { z } from "zod";

import { allowComputer } from "../src/logins";
import { listOrganizations } from "../src/people";
import { addProject } from "../src/projects";
import { site } from "../src/site";

const Answer = z.object({ page: z.string() });
type Page = "one" | "two" | "broken";

const { address, domains, secrets } = inject("cloud");
passOn({ to: address, domains });

export const local = await startTestSite(site, { secrets });
afterAll(() => local.stop());

/** Does something else right before the next request to an address with these letters. */
export function before(address: string, work: () => Promise<void>) {
  const { fetch } = globalThis;
  globalThis.fetch = async (input, init) => {
    if (new Request(input).url.includes(address)) {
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

/** Somebody who was invited, with a project and the login of their command. */
export async function invite(name: string) {
  const visitor = await local.visitor({ email: `${name}@example.com`, name });
  const accountId = visitor.accountId ?? "";
  const { organizationId, projectId } = await visitor.run(async () => {
    const [organization] = await listOrganizations(accountId);
    const organizationId = organization?.id ?? "";
    const { id: projectId } = await addProject(organizationId, `${name}-site`);
    return { organizationId, projectId };
  });
  const secret = crypto.randomUUID();
  const code = await visitor.run(() =>
    allowComputer({ request: hashOf(secret), computer: `${name}'s laptop` }),
  );
  const { token } = await commandOf(visitor)((cloud) =>
    cloud.login.finish({ payload: { secret, code } }),
  );
  const ask = commandOf(visitor, token);
  const params = { project: `${name}-site` };
  const want = (build: string) =>
    ask((cloud) => cloud.project.deploy({ params, payload: { build } }));
  return {
    visitor,
    accountId,
    organizationId,
    projectId,
    token,
    params,
    ask,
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
    /** What visitors of the project read. */
    async page() {
      const response = await fetch(`https://${name}-site.sites.example/`);
      return response.ok ? Answer.parse(await response.json()).page : null;
    },
  };
}

async function upload(
  ask: ReturnType<typeof commandOf>,
  params: { readonly project: string },
  page: string,
) {
  const packed = inject("builds")[page];
  if (!packed) throw new Error(`There is no build "${page}".`);
  const payload = { manifest: JSON.parse(packed.manifest) };
  const offer = () => ask((cloud) => cloud.project.offer({ params, payload }));
  for (const { hash, url, headers } of (await offer()).missing) {
    const bytes = Uint8Array.from(atob(packed.files[hash] ?? ""), (letter) => letter.charCodeAt(0));
    await fetch(url, { method: "PUT", headers, body: bytes });
  }
  const { build, missing } = await offer();
  if (missing.length) throw new Error("The platform didn't get all files.");
  return build;
}
