import { files } from "@repo/files/contract";
import { answerTo, defineModule, doing, type ExplainJob } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { transcripts } from "./contract/index.ts";
import { migrations } from "./tables.ts";
import { forStaff } from "./texts/staff/index.ts";
import { ask, look, recordingThing, writeAgain } from "./writing/ask.ts";
import { write, writeJob } from "./writing/write.ts";

const readWork = Schema.decodeUnknownOption(writeJob.payloadSchema);
const explainJob: ExplainJob = (_, payload) => {
  const { name = "", needs = "settings.edit" } = Option.getOrUndefined(readWork(payload)) ?? {};
  return {
    needs,
    title: forStaff.said("job.write", { name }),
  };
};

/** Writes down what is said in a recording that staff uploaded. */
export const transcriptsModule = defineModule(transcripts, {
  migrations,
  handlers: { look, write: ask },
  jobs: [doing(writeJob, (work) => Effect.catchTag(write(work), "ListeningFailed", Effect.die))],
  answers: [answerTo(files, "replaced", writeAgain)],
  explainJob,
  things: { recording: recordingThing },
});
