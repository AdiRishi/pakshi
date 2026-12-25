import { call, calls } from "@repo/runtime/contract";
import * as Schema from "effect/Schema";

/** The ID of an uploaded file. Whoever asks must be able to see an entry that has it. */
const input = { recording: Schema.String };

/** The seconds in which somebody starts and ends to say it. */
export const Line = Schema.Struct({
  at: Schema.Finite,
  end: Schema.Finite,
  text: Schema.String,
});

const Transcript = Schema.Struct({
  /**
   * `none` until somebody asks for it. `failed` waits for somebody to ask again, and it then goes on
   * where it stopped.
   */
  state: Schema.Literals(["none", "writing", "failed", "done"]),
  /** How much of the recording is done, from 0 to 1. */
  share: Schema.Finite,
  /**
   * What is in the way, for staff. With `none`, nobody can ask for it here, and with `writing`,
   * Pakshi tries again by itself.
   */
  why: Schema.NullOr(Schema.String),
  /** Only with `done`. It is empty if nobody speaks. */
  lines: Schema.Array(Line),
});

/**
 * Pakshi writes down what is said in a recording. The transcript belongs to the recording and to no
 * entry, so it never changes what staff wrote. Studio puts it into an entry when somebody says so.
 */
export const TranscriptStaffCalls = calls(
  /** Cheap enough to ask every few seconds. */
  call("transcripts.look", { input, output: Transcript, staff: { area: "own" } }),
  /** Starts it, or goes on after a failure. It takes minutes, and works while nobody looks. */
  call("transcripts.write", { input, output: Transcript, staff: { area: "own" } }),
);
export type Transcript = typeof Transcript.Type;
