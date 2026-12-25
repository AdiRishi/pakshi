import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { answersField, keyOf } from "../schema/layout.ts";
import type { Stored } from "../values/encode.ts";

const key = {
  answers: keyOf("answers", answersField),
  question: keyOf("question", { kind: "text" }),
  answer: keyOf("answer", { kind: "text" }),
};
const readAnswers = Schema.decodeUnknownOption(
  Schema.Array(Schema.Record(Schema.String, Schema.NullOr(Schema.String))),
);

/** What somebody answered to the questions of staff, in the stored values of a form. */
export const answersIn = (stored: Stored) =>
  Option.getOrElse(readAnswers(stored[key.answers]), () => []).map((item) => ({
    question: item[key.question] ?? "",
    answer: item[key.answer] ?? "",
  }));
