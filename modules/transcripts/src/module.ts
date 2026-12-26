import { defineModule, doing, type ExplainJob } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { transcripts } from "./contract/index.ts";
import { migrations } from "./tables.ts";
import { ask, look } from "./writing/ask.ts";
import { write, writeJob } from "./writing/write.ts";

const readWork = Schema.decodeUnknownOption(writeJob.payloadSchema);
const explainJob: ExplainJob = (_, payload) => {
  const { name = "", needs = "settings.edit" } = Option.getOrUndefined(readWork(payload)) ?? {};
  return {
    needs,
    title: {
      en: `The transcript of "${name}" isn't written yet`,
      fr: `La transcription de « ${name} » n'est pas encore écrite`,
    },
  };
};

/** Writes down what is said in a recording that staff uploaded. */
export const transcriptsModule = defineModule(transcripts, {
  migrations,
  handlers: { look, write: ask },
  jobs: [doing(writeJob, (work) => Effect.catchTag(write(work), "ListeningFailed", Effect.die))],
  explainJob,
});
