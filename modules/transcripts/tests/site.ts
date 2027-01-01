import type { Ai_Cf_Openai_Whisper_Large_V3_Turbo_Output as WhisperOutput } from "@cloudflare/workers-types";
import { signedInLayer } from "@repo/accounts/runtime";
import { Collections } from "@repo/data";
import type { DataCall } from "@repo/data/contract";
import type { DataStaffCall } from "@repo/data/contract/staff";
import { dataModule } from "@repo/data/runtime";
import { type SiteDefinition, withWhatComes, siteFormat } from "@repo/definition";
import { pretendEmail } from "@repo/email/pretend";
import { Files } from "@repo/files";
import { files } from "@repo/files/contract";
import { filesLayer, filesModule } from "@repo/files/runtime";
import type { OperationsOf } from "@repo/module/contract";
import type { JobMessage } from "@repo/module/host";
import {
  ask as askModule,
  type AudioService,
  Database,
  type Staff,
  WorkersAi,
} from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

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
    schools: { made: "records", fields: { name: { kind: "text" } } },
    lessons: {
      made: "records",
      staffScope: "schoolId",
      fields: {
        schoolId: { kind: "reference", to: "schools" },
        recording: { kind: "file" },
      },
    },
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

/** How long the sound is that the model gets, without the code that cut it. */
function secondsOf(sound: Uint8Array, type: string) {
  if (type === "audio/ogg") return 5;
  if (type === "audio/wav") return (sound.length - 44) / 8000;
  if (type === "audio/mpeg") return sound.length / 1000;
  let frames = 0;
  for (let at = 0; at < sound.length; frames += 1) {
    const [, , , high = 0, middle = 0, low = 0] = sound.subarray(at, at + 6);
    const size = ((high & 3) << 11) | (middle << 3) | (low >> 5);
    if (size < 7 || at + size > sound.length) throw new Error("Invalid AAC frame");
    at += size;
  }
  return (frames * 1024) / 8000;
}

interface Model {
  readonly submit?: AudioService["submit"];
  /** How much the model has room for in each half minute, as Whisper with Hindi. */
  readonly room?: number;
}

const allow: AudioService["submit"] = async (_seconds, _deadline, start) => {
  await start();
  return { kind: "started" };
};

/**
 * Whisper returns one phrase per ten seconds. When it runs out of room, its last
 * word lasts until the half minute ends. Unmarked audio stands for "row".
 */
export function pretendModel({ submit = allow, room = 30 }: Model = {}) {
  let untimed: string | undefined;
  let submitted = 0;
  let beforeReply: (() => Promise<void>) | undefined;
  const ai = {
    async run(
      _: string,
      { audio }: { audio: { body: ReadableStream; contentType: string } },
    ): Promise<WhisperOutput> {
      const sound = await new Response(audio.body).bytes();
      const seconds = secondsOf(sound, audio.contentType);
      submitted += seconds;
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
      const wordAt = (start: number) => {
        if (audio.contentType !== "audio/wav") return "row";
        const offset = 44 + start * 8000;
        if (sound[offset] === 128) return "row";
        return new TextDecoder().decode(sound.subarray(offset, sound.indexOf(0, offset)));
      };
      const segments = Array.from({ length: Math.ceil(seconds / 10) }, (__, index) => ({
        words: [0, 1, 2, 3].flatMap((place) => {
          const start = index * 10 + place * 2.5;
          const isLastHeard = start % 30 < room && start % 30 >= room - 2.5;
          const end = isLastHeard ? start - (start % 30) + 30 : start + 2.5;
          return start + 0.5 < seconds && start % 30 < room
            ? [{ word: " " + wordAt(start), start, end: Math.min(end, seconds) }]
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
    get submittedSeconds() {
      return submitted;
    },
    loseNextReply() {
      beforeReply = async () => {
        throw new Error("Workers AI did not respond.");
      };
    },
    // SAFETY: Nothing else is asked of Workers AI here.
    layer: Layer.succeed(WorkersAi, { ai: ai as Ai, audio: { submit } }),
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
      Layer.provideMerge(signedInLayer),
      Layer.provideMerge(
        pretendEmail(() => {
          throw new Error("This site sends no emails.");
        }),
      ),
      Layer.provideMerge(listening),
      Layer.provideMerge(filesLayer({ bucket: env.FILES, secret: Redacted.make("secret") })),
    ),
    caller: { staff: editor },
    twice,
    onFailedJob: (message) => failed.push(message),
  });
  const ask = site.asking<OperationsOf<typeof transcripts>>();
  const staff = site.asking<DataStaffCall>({
    staff: { ...editor, permissions: withWhatComes(definition, ["website.edit"]) },
  });
  const write = site.asking<DataCall>({ staff: null });
  return {
    work: site.work,
    settle: site.settle,
    advanceTo: site.advanceTo,
    /** Uploads a recording for a talk, and gives its ID. */
    upload: (file: File) =>
      site.during(
        Effect.gen(function* () {
          const files = yield* Files;
          const { batch } = yield* Database;
          const id = yield* files.save(file, { image: false });
          yield* batch(files.use({ collection: "talks", id: id + "/draft" }, [id]));
          return id;
        }),
      ),
    pending: (file: File) => site.during(Files.use((files) => files.save(file, { image: false }))),
    addToLibrary: (id: string) => staff("media.add", { ids: [id] }),
    saveTalk: (id: string) =>
      staff("content.save_draft", {
        collection: "talks",
        id: "welcome",
        language: "en",
        revision: null,
        seo: null,
        values: { recording: { $stored: { id } } },
      }),
    lesson: (id: string) =>
      write("data.write", {
        changes: [
          { change: "create", collection: "schools", id: "hill", values: { name: "Hill" } },
          {
            change: "create",
            collection: "lessons",
            id: "singing",
            values: { schoolId: "hill", recording: { $stored: { id } } },
          },
        ],
      }),
    removeLesson: () =>
      write("data.write", {
        changes: [
          { change: "delete", collection: "lessons", id: "singing", forever: true, if: null },
        ],
      }),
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
          yield* batch(yield* files.erase("talks", sql`SELECT ${recording} AS id`));
        }),
      ),
    look: (recording: string, staff: Partial<Staff> = {}) =>
      ask("transcripts.look", { recording }, { staff: { ...editor, ...staff } }),
    write: (recording: string, staff: Partial<Staff> = {}) =>
      ask("transcripts.write", { recording }, { staff: { ...editor, ...staff } }),
    /** Tries the jobs again that failed. */
    async tryAgain() {
      for (const message of failed.splice(0)) await site.deliver(message, 2);
      await site.settle();
    },
  };
}
