import { randomUUID } from "node:crypto";

import {
  type Installation,
  openEngine,
  type OwnRuntime,
  type Project,
  type Wish,
} from "@repo/cloud-projects";
import { bindingsOver } from "@repo/cloud-projects/testing/bindings";
import { newDeployerKey } from "@repo/definition/hosting";
import { backupCalls, databaseCalls, type packBuild } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { account, token } from "./account.ts";
import { onComputer } from "./on-computer.ts";

export type Packed = ReturnType<typeof packBuild>;

export interface Place {
  readonly installation: Installation;
  readonly passOn: typeof fetch;
  /** What the engine brings along. The proof stores two versions before it begins. */
  readonly runtime: OwnRuntime;
}

/** One project, as the later Cloud site will know it: its record, and what may be asked of it. */
export function openProject({ installation, passOn, runtime }: Place, name: string) {
  const project: Project = { id: randomUUID(), name };
  let wanted: Wish = { state: "offline", goesAt: null };
  let known = 0;
  let calls = 0;
  const bindings = bindingsOver(passOn);
  const cloud = openEngine({
    installation,
    account,
    token,
    ...bindings,
    runtime,
    fetch: (input, init) => {
      if (new Request(input, init).url.startsWith("https://api.cloudflare.com/")) calls += 1;
      return passOn(input, init);
    },
  });
  const at = (path: string) => `https://${name}.${installation.sitesDomain}${path}`;

  const converge = (report?: (step: string) => Promise<void>) =>
    cloud.converge(project, {
      wanted: async () => ({ ...wanted, known }),
      noteRelease: async (release) => void (known = release),
      ...(report && { report }),
    });

  /** Does something, and says how long it took and how often it asked Cloudflare. */
  const count = async <Outcome>(work: () => Promise<Outcome>) => {
    const [start, before] = [performance.now(), calls];
    const outcome = await work();
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    return { outcome, seconds, calls: calls - before };
  };

  /** What a command asks the project's Runtime, with a key for one purpose. */
  const openRuntime = async (purpose: "backup" | "restore") => {
    const outcome = await cloud.openDoor(project, purpose, "proof");
    if (outcome.status !== "done") throw new Error(outcome.reason);
    const { url, headers } = outcome;
    const door = { who: "The Runtime", url, headers: Effect.succeed(headers) };
    return { ...backupCalls(door), ...databaseCalls(door) };
  };

  return {
    project,
    cloud,
    converge,
    openRuntime,
    /**
     * Reads the project's database, which only its Runtime can open. Gives a list for each row. No
     * command gets a key for this, so it leaves the file of one where the platform does.
     */
    async query(sql: string) {
      const { key, file } = await newDeployerKey(Date.now());
      const place = encodeURIComponent(`projects/${project.id}/${file}`);
      const left = await passOn(
        `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${installation.builds}/objects/${place}`,
        { method: "PUT", headers: { Authorization: `Bearer ${token}` }, body: "" },
      );
      if (!left.ok) throw new Error(`The file of a key gave ${left.status}.`);
      const { askDatabase } = databaseCalls({
        who: "The Runtime",
        url: `https://${name}.${installation.studioDomain}`,
        headers: Effect.succeed({ Authorization: `Bearer ${key}` }),
      });
      const [rows = []] = await onComputer(askDatabase([{ sql }]), passOn);
      return rows;
    },
    count,
    want: (next: Wish) => {
      wanted = next;
    },
    /** What the CLI does: it offers the build, uploads what is missing, and offers it again. */
    async upload({ manifest, files }: Packed) {
      for (;;) {
        const offer = await cloud.offerBuild(project, JSON.parse(JSON.stringify(manifest)), []);
        if (offer.status !== "done") throw new Error(offer.reason);
        if (!offer.missing.length) return offer.build;
        await Promise.all(
          offer.missing.map(async ({ hash }) => {
            const found = await cloud.findUpload(project, offer.build, hash);
            if (found.status !== "done") throw new Error(found.reason);
            const bytes = files.get(hash) ?? new Uint8Array();
            await bindings.builds.put(found.key, bytes, { sha256: hash });
          }),
        );
      }
    },
    /** The same for `converge`, with its steps. */
    measure: async () => {
      const start = performance.now();
      const since = () => ((performance.now() - start) / 1000).toFixed(1);
      const steps: string[] = [];
      const report = async (step: string) => void steps.push(`${since()} ${step}`);
      return { ...(await count(() => converge(report))), steps };
    },
    passOn,
    bindings,
    runtime,
    open: (path = "/", init?: RequestInit) => passOn(at(path), init),
    openStudio: (path: string, init?: RequestInit) =>
      passOn(`https://${name}.${installation.studioDomain}${path}`, init),
    post: (what: "book" | "email" | "workflow" | "long workflow", booking: string) =>
      passOn(at(`/try?do=${encodeURIComponent(what)}&name=${encodeURIComponent(booking)}`), {
        method: "POST",
      }),
    bookings: async (): Promise<string[]> => (await passOn(at("/try"))).json(),
  };
}
export type OpenProject = ReturnType<typeof openProject>;
