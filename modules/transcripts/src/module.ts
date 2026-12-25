import type { Collections } from "@repo/data";
import type { Files } from "@repo/files";
import { calls } from "@repo/module/contract";
import {
  type Database,
  type ExplainJob,
  inModule,
  type Jobs,
  type Module,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { TranscriptStaffCalls } from "./contract/index.ts";
import type { Listening } from "./listening/listening.ts";
import { migrations } from "./tables.ts";
import { ask, look } from "./writing/ask.ts";
import { type Work, write, writeJob } from "./writing/write.ts";

const TranscriptJobs = calls(writeJob);
type Services = Collections | Database | Files | Jobs | Listening;

const readWork = Schema.decodeUnknownOption(writeJob.payloadSchema);
const explainJob: ExplainJob = (_, payload) => {
  const { name = "", area = "content" } = Option.getOrUndefined(readWork(payload)) ?? {};
  return {
    area,
    title: {
      en: `The transcript of "${name}" isn't written yet`,
      fr: `La transcription de « ${name} » n'est pas encore écrite`,
    },
  };
};

/** Writes down what is said in a recording that staff uploaded. */
export const transcriptsModule: Module = {
  id: "transcripts",
  migrations,
  staff: TranscriptStaffCalls,
  jobs: TranscriptJobs,
  explainJob,
};

const CallsLayer = TranscriptStaffCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "transcripts.look": handle(look),
    "transcripts.write": handle(ask),
  })),
);

const JobsLayer = TranscriptJobs.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "transcripts.write_piece": handle((work: Work) =>
      Effect.catchTag(write(work), "ListeningFailed", Effect.die),
    ),
  })),
);

export const transcriptsLayer = Layer.mergeAll(CallsLayer, JobsLayer);
