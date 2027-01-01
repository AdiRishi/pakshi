import type { access } from "@repo/access/contract";
import { accessModule } from "@repo/access/runtime";
import type { accounts } from "@repo/accounts/contract";
import { accountsModule, Auth, signedInLayer } from "@repo/accounts/runtime";
import { deleteEntry, openDraft, publish, saveDraft, unpublish } from "@repo/data";
import { Collections } from "@repo/data";
import type { Row } from "@repo/data/contract";
import { dataModule } from "@repo/data/runtime";
import {
  type FieldDefinition,
  type Fields,
  type SiteDefinition,
  siteFormat,
} from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { pretendEmail } from "@repo/email/pretend";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { runTaken, takeJobs } from "@repo/kernel";
import type { OperationsOf } from "@repo/module/contract";
import { dispatcherOf } from "@repo/module/host";
import { Bucket, CodesADay, Settings } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";

import type { search } from "../src/contract/index.ts";
import { SearchIndex, searchModule, type SearchBinding } from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

export const text: FieldDefinition = { kind: "text" };

export const siteOf = (
  collections: { readonly [name: string]: Fields },
  options: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: siteFormat,
  name: "An archive",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: Object.fromEntries(
    Object.entries(collections).map(([name, fields]) => [name, { made: "content", fields }]),
  ),
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...options,
});

interface Asked {
  readonly visitor?: boolean;
  readonly session?: string;
  readonly where?: Readonly<Record<string, Json>>;
  readonly mode?: "fullText" | "semantic" | "hybrid" | "exact";
  readonly in?: readonly string[];
  readonly limit?: number;
  readonly languages?: readonly [string, ...string[]];
}

const secret = Redacted.make("secret");

/** A site with the real data and files modules, which finds what its content says. */
export async function openSite(
  first: SiteDefinition,
  instance?: SearchBinding,
  optionsForJobs: {
    scheduled?: boolean;
    twice?: boolean;
    outage?: boolean;
    useTestClock?: boolean;
    clock?: { now: number };
  } = {},
) {
  const site = await openModules({
    beforeSending: () => (optionsForJobs.scheduled ? false : undefined),
    definition: first,
    modules: [filesModule, accountsModule, dataModule, accessModule, searchModule],
    layer: (storage) =>
      Collections.layer.pipe(
        Layer.provideMerge(Layer.merge(signedInLayer, Auth.layer({ storage, secret }))),
        Layer.provideMerge(SearchIndex.layer(instance)),
        Layer.merge(optionsForJobs.useTestClock ? TestClock.layer() : Layer.empty),
        Layer.provideMerge(
          Layer.mergeAll(
            filesLayer({ bucket: env.FILES, secret }),
            Settings.layer({}),
            Layer.succeed(Bucket, env.FILES),
            Layer.succeed(CodesADay, { most: null }),
            pretendEmail(() => {
              throw new Error("This site sends no emails.");
            }),
          ),
        ),
      ),
    twice: optionsForJobs.twice ?? false,
    ...(optionsForJobs.clock && { clock: optionsForJobs.clock }),
    ...(optionsForJobs.outage && { onFailedJob: () => undefined }),
  });
  const { during } = site;
  /** Claim one job per wake. A new revision can supersede a running attempt. */
  const room = { places: 2, left: 1 };
  const take = takeJobs({ secret: room, pakshi: room, site: room, both: room, services: room });
  const jobs = dispatcherOf([], searchModule.work);
  const work = (started?: () => void) => {
    if (!optionsForJobs.scheduled) return site.work();
    return during(
      Effect.gen(function* () {
        const [job] = yield* take;
        if (!job) return false;
        yield* runTaken(job, (name, payload) => {
          started?.();
          return jobs.run(name, payload);
        });
        return true;
      }),
    );
  };

  const follow = (definition: SiteDefinition) =>
    during(searchModule.whenLive?.(definition) ?? Effect.void);
  await follow(first);

  const ask = site.asking<OperationsOf<typeof search | typeof access | typeof accounts>>();
  const options = ({ in: collections, limit = 10, where }: Asked) => ({
    in: collections ?? null,
    limit,
    ...(where && { where }),
  });
  const caller = ({ visitor, session }: Asked) =>
    visitor || session
      ? {
          actor: "visitor" as const,
          visitor: { session: session ?? null, guest: null, preview: null, address: null },
        }
      : {};

  const known = new Set<string>();
  let entries = 0;
  /** A `File` stands for an upload. */
  async function draft(
    collection: string,
    values: { readonly [field: string]: Json | File },
    { id = `entry-${(entries += 1)}`, language = "en" } = {},
  ) {
    const files = Object.values(values).filter((value) => value instanceof File);
    const row: Row = Object.fromEntries(
      Object.entries(values).map(([name, value]) => [
        name,
        value instanceof File ? { $file: files.indexOf(value) } : value,
      ]),
    );
    const name = { collection, id };
    const revision = known.has(id) ? (await during(openDraft(name, language))).revision : null;
    const saved = await during(saveDraft({ ...name, language, values: row, revision }), {
      files,
    });
    known.add(id);
    return { ...name, languages: [language], revision: saved.revision };
  }

  return {
    release: async (definition: SiteDefinition) => {
      await site.release(definition);
      await follow(definition);
    },
    draft,
    publishDraft: (entry: Awaited<ReturnType<typeof draft>>, release: number) =>
      during(publish(entry), { release }),
    async publish(...args: Parameters<typeof draft>) {
      const entry = await draft(...args);
      await during(publish(entry));
      return entry.id;
    },
    unpublish: async (collection: string, id: string) => {
      const { revision } = await during(openDraft({ collection, id }, "en"));
      await during(unpublish({ collection, id, languages: ["en"], revision }));
    },
    delete: (collection: string, id: string) =>
      during(
        Effect.flatMap(openDraft({ collection, id }, "en"), ({ revision }) =>
          deleteEntry({ collection, id, revision }),
        ),
      ),
    async settle() {
      if (!optionsForJobs.scheduled) return site.settle();
      while (await work());
    },
    work,
    tick: site.tick,
    elapse: (ms: number) => site.run(TestClock.adjust(ms)),
    async nightly() {
      for (const { job, payload } of searchModule.schedules?.(first) ?? [])
        await site.runJob(job, payload);
    },
    rebuild: () =>
      ask(
        "search.rebuild",
        {},
        {
          staff: {
            id: "asha",
            name: "Asha",
            email: "asha@example.com",
            language: "en",
            permissions: ["settings.edit"],
            hasAuthenticator: false,
            passedSecondStep: false,
          },
        },
      ),
    reader: async (id: string) =>
      (await ask("accounts.sync", { id, email: null, emailVerified: false })).id,
    give: (accountId: string, id: string) =>
      ask("access.give", { accountId, opens: { talks: id }, until: null }),
    revoke: (accountId: string, id: string) =>
      ask("access.end", { accountId, opens: { talks: id } }),
    find: (words: string, asked: Asked = {}) =>
      ask(
        "search.find",
        {
          words,
          languages: asked.languages ?? null,
          ...options(asked),
          mode: asked.mode ?? "hybrid",
        },
        caller(asked),
      ),
    like: (
      collection: string,
      id: string,
      asked: Asked & { mode?: "fullText" | "semantic" | "hybrid" } = {},
    ) =>
      ask(
        "search.like",
        {
          entry: { [collection]: id },
          language: null,
          mode: asked.mode ?? "hybrid",
          ...options(asked),
        },
        caller(asked),
      ),
  };
}
