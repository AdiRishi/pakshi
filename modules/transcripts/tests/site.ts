import { Accounts, CurrentAccount } from "@repo/accounts";
import { Collections } from "@repo/data";
import { dataModule } from "@repo/data/runtime";
import { type SiteDefinition, withWhatComes, siteFormat } from "@repo/definition";
import { pretendEmail } from "@repo/email/pretend";
import { Files } from "@repo/files";
import { files } from "@repo/files/contract";
import { filesLayer, filesModule } from "@repo/files/runtime";
import type { OperationsOf } from "@repo/module/contract";
import type { JobMessage } from "@repo/module/host";
import { ask as askModule, Database, Refusal, type Staff, WorkersAi } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { expect } from "vitest";

import type { transcripts } from "../src/contract/index.ts";
import { transcriptsModule } from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A teacher's archive",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {
    talks: {
      made: "content",
      fields: {
        recording: { kind: "file" },
        words: { kind: "transcript", from: "recording", optional: true },
      },
    },
  },
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

const editor: Staff = {
  id: "mira",
  name: "Mira",
  email: "mira@archive.example",
  permissions: withWhatComes(definition, ["website.read"]),
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
};

/** Nobody signs in on this site, and it sends no emails. */
const nobody = Layer.mergeAll(
  Layer.effect(
    CurrentAccount,
    Effect.map(Database, ({ sql }) => ({
      id: Effect.succeed(null),
      require: Effect.fail(new Refusal({ code: "signed_out", message: "Nobody is signed in." })),
      query: Effect.succeed(sql<object>`SELECT NULL AS account_id`),
      chosenIn: () => Effect.succeed(null),
    })),
  ),
  Layer.effect(
    Accounts,
    Effect.map(Database, ({ sql }) => ({
      describe: () => Effect.succeed(new Map()),
      titles: () => Effect.succeed(new Map()),
      canSignIn: () => Effect.succeed(false),
      bringIn: () => Effect.die(new Error("Nobody imports people here.")),
      countUninvited: Effect.succeed(0),
      findByEmail: () => Effect.succeed(null),
      exists: () => sql<object>`SELECT 1`,
      versionOf: () => Effect.succeed("1"),
    })),
  ),
  pretendEmail(() => {
    throw new Error("This site sends no emails.");
  }),
);

/** How long the sound is that the model gets, without the code that cut it. */
function secondsOf(sound: Uint8Array, type: string) {
  if (type === "audio/ogg") return 5;
  if (type === "audio/wav") return (sound.length - 44) / 8000;
  if (type === "audio/mpeg") return sound.length / 1000;
  let frames = 0;
  for (let at = 0; at < sound.length; frames += 1) {
    const [, , , high = 0, middle = 0, low = 0] = sound.subarray(at, at + 6);
    at += ((high & 3) << 11) | (middle << 3) | (low >> 5);
  }
  return (frames * 1024) / 8000;
}

interface Model {
  readonly hoursADay?: number | null;
  /** How much the model has room for in each half minute, as Whisper with Hindi. */
  readonly room?: number;
}

/**
 * Stands in for Workers AI. Somebody says "row" every 2.5 seconds, also across a cut, and four of them
 * are a phrase. When the model has no room left, its last word lasts until the half minute ends.
 */
export function pretendModel({ hoursADay = null, room = 30 }: Model = {}) {
  let failures = 0;
  let untimed: string | undefined;
  let heard = 0;
  let beforeReply: (() => Promise<void>) | undefined;
  const ai = {
    async run(_: string, { audio }: { audio: { body: ReadableStream; contentType: string } }) {
      const sound = await new Response(audio.body).bytes();
      if (failures > 0) {
        failures -= 1;
        throw new Error("Try later.");
      }
      const seconds = secondsOf(sound, audio.contentType);
      heard += seconds;
      if (beforeReply) {
        const run = beforeReply;
        beforeReply = undefined;
        await run();
      }
      if (untimed !== undefined) {
        const text = untimed;
        untimed = undefined;
        return { text };
      }
      const segments = Array.from({ length: Math.ceil(seconds / 10) }, (__, index) => ({
        words: [0, 1, 2, 3].flatMap((place) => {
          const start = index * 10 + place * 2.5;
          const isLastHeard = start % 30 < room && start % 30 >= room - 2.5;
          const end = isLastHeard ? start - (start % 30) + 30 : start + 2.5;
          return start + 0.5 < seconds && start % 30 < room
            ? [{ word: " row", start, end: Math.min(end, seconds) }]
            : [];
        }),
      }));
      return {
        text: segments.flatMap(({ words }) => words.map(({ word }) => word)).join(""),
        segments: segments.filter(({ words }) => words.length),
      };
    },
  };
  return {
    replyWithoutTimings: (text: string) => {
      untimed = text;
    },
    beforeNextReply: (work: () => Promise<void>) => {
      beforeReply = work;
    },
    get heardSeconds() {
      return heard;
    },
    /** The next so many calls get no answer. */
    fail: (times: number) => (failures = times),
    // SAFETY: Nothing else is asked of Workers AI here.
    layer: Layer.succeed(WorkersAi, { ai: ai as Ai, hoursHeardADay: hoursADay }),
  };
}

/** A computer without Cloudflare's models. */
export const noModel = Layer.succeed(WorkersAi, null);

/** A site with the real files and data modules, and staff who ask for transcripts. */
export async function openSite(
  listening: Layer.Layer<WorkersAi>,
  clock: { now: number } = { now: Date.parse("2027-05-01T10:00:00Z") },
  twice = false,
) {
  const failed: JobMessage[] = [];
  const site = await openModules({
    definition,
    clock,
    modules: [filesModule, dataModule, transcriptsModule],
    layer: Collections.layer.pipe(
      Layer.provideMerge(nobody),
      Layer.provideMerge(listening),
      Layer.provideMerge(filesLayer({ bucket: env.FILES, secret: Redacted.make("secret") })),
    ),
    caller: { staff: editor },
    twice,
    onFailedJob: (message) => failed.push(message),
  });
  const ask = site.asking<OperationsOf<typeof transcripts>>();
  return {
    settle: site.settle,
    advanceTo: site.advanceTo,
    /** Uploads a recording for a talk, and gives its ID. */
    upload: (file: File) =>
      site.during(
        Effect.gen(function* () {
          const files = yield* Files;
          const { batch } = yield* Database;
          const id = yield* files.save(file, { image: false });
          yield* batch(files.use({ collection: "talks", id: "first/draft" }, [id]));
          return id;
        }),
      ),
    /** Staff put another recording in its place, wherever it is used. */
    replace: (recording: string, by: File) =>
      site.during(
        Effect.gen(function* () {
          const { keep, save } = yield* Files;
          yield* keep([{ id: recording, alt: {} }]);
          const next = yield* save(by, { image: false });
          yield* askModule(files, "replace", { id: recording, by: next, alt: {} });
        }),
      ),
    /** Staff delete the only record with this file for ever. */
    deleteForever: (recording: string) =>
      site.during(
        Effect.gen(function* () {
          const files = yield* Files;
          const { sql, batch } = yield* Database;
          yield* batch(yield* files.erase("talks", sql`SELECT 'first' AS id`));
          expect((yield* files.describe([recording], { private: true })).size).toBe(0);
        }),
      ),
    look: (recording: string, staff: Partial<Staff> = {}) =>
      ask("transcripts.look", { recording }, { staff: { ...editor, ...staff } }),
    write: (recording: string) => ask("transcripts.write", { recording }),
    /** Tries the jobs again that failed. */
    async tryAgain() {
      for (const message of failed.splice(0)) await site.deliver(message, 2);
      await site.settle();
    },
  };
}
