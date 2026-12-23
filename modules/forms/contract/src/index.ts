import type * as Site from "@repo/forms-contract/site";
import * as Schema from "effect/Schema";

const positive = Schema.Int.check(Schema.isGreaterThan(0));
const question = {
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  required: Schema.optionalKey(Schema.Boolean),
};

export const Question = Schema.Union([
  Schema.Struct({
    ...question,
    control: Schema.Literal("text"),
    maxLength: Schema.optionalKey(positive),
  }),
  Schema.Struct({
    ...question,
    control: Schema.Literal("integer"),
    min: Schema.optionalKey(Schema.Int),
    max: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({ ...question, control: Schema.Literal("date") }),
  Schema.Struct({
    ...question,
    control: Schema.Literal("choice"),
    options: Schema.Array(Schema.NonEmptyString),
  }),
]);
export type Question = typeof Question.Type;

export const Control = Schema.Union(Question.members.map((member) => member.fields.control));
export type Control = typeof Control.Type;

export const FormDefinition = Schema.Struct({
  controls: Schema.Array(Control).check(Schema.isNonEmpty()),
  required: Schema.Record(Schema.String, Control),
  initialQuestions: Schema.Array(Question),
});
export type FormDefinition = typeof FormDefinition.Type;

export const FormsConfig = Schema.Struct({
  id: Schema.Literal("forms"),
  definitions: Schema.Record(Schema.String, FormDefinition).check(Schema.isMinProperties(1)),
  notify: Schema.optionalKey(Schema.NonEmptyString),
});
export type FormsConfig = typeof FormsConfig.Type;

export const SiteConfig = Schema.Struct({
  modules: Schema.Record(Schema.String, FormsConfig).check(Schema.isBetweenProperties(1, 1)),
});
export type SiteConfig = typeof SiteConfig.Type;

export const PublishedForm = Schema.Struct({
  revision: positive,
  questions: Schema.Array(Question),
});
export type PublishedForm = typeof PublishedForm.Type;

export const Answers = Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite]));
export type Answers = typeof Answers.Type;

export const SubmitInput = Schema.Struct({
  revision: positive,
  idempotencyKey: Schema.NonEmptyString,
  answers: Answers,
});
export type SubmitInput = typeof SubmitInput.Type;

const conflict = Schema.Struct({ status: Schema.Literal("conflict") });
const invalid = Schema.Struct({
  status: Schema.Literal("invalid"),
  errors: Schema.Record(Schema.String, Schema.String),
});

export const SubmitResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("accepted"), receipt: Schema.NonEmptyString }),
  Schema.Struct({ status: Schema.Literal("changed"), form: PublishedForm }),
  invalid,
  conflict,
  Schema.Struct({ status: Schema.Literal("forbidden") }),
]);
export type SubmitResult = typeof SubmitResult.Type;

export interface SiteApi {
  guest(credential?: string): Promise<string>;
  get(formId: string): Promise<Site.PublishedForm | null>;
  submit(
    formId: string,
    input: Site.SubmitInput,
    credential: string | undefined,
  ): Promise<Site.SubmitResult>;
}

export const Draft = Schema.Struct({
  version: Schema.Natural,
  questions: Schema.Array(Question),
});
export type Draft = typeof Draft.Type;

export const DraftResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved"), draft: Draft }),
  conflict,
]);
export type DraftResult = typeof DraftResult.Type;

export const PublishInput = Schema.Struct({ version: Schema.Natural });
export type PublishInput = typeof PublishInput.Type;

export const PublishResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("published"), form: PublishedForm }),
  invalid,
  conflict,
]);
export type PublishResult = typeof PublishResult.Type;

export const Submission = Schema.Struct({
  form: Schema.NonEmptyString,
  receipt: Schema.NonEmptyString,
  ...PublishedForm.fields,
  answers: Answers,
  submittedAt: Schema.Natural,
});
export type Submission = typeof Submission.Type;

export const Notification = Schema.Struct({
  status: Schema.Literals(["pending", "failed", "sent"]),
  attempts: Schema.Natural,
  error: Schema.NullOr(Schema.String),
});
export type Notification = typeof Notification.Type;

export const SubmissionDetail = Schema.Struct({
  ...Submission.fields,
  notification: Schema.NullOr(Notification),
});
export type SubmissionDetail = typeof SubmissionDetail.Type;

export { initialQuestions, validateQuestions } from "./questions.ts";
