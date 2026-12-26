import { contract, operation } from "@repo/module/contract";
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
export const transcripts = contract("transcripts", {
  operations: {
    /** Cheap enough to ask every few seconds. */
    look: operation({
      says: "How far a recording is written down, and what is said in it.",
      input,
      output: Transcript,
      who: { staff: { can: "any staff" } },
      reads: true,
    }),
    /** It takes minutes, and works while nobody looks. */
    write: operation({
      says: "Writes down what is said in a recording, or goes on after a failure.",
      input,
      output: Transcript,
      who: { staff: { can: "any staff" } },
      thing: "recording",
      // Looking up the recording signs its address, which is a hash.
      waits: true,
    }),
  },
});
export type Transcript = typeof Transcript.Type;
