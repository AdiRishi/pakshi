import type * as Site from "@repo/forms-contract/site";
import * as Schema from "effect/Schema";

import { fileTypes, maxFileBytes } from "./questions.ts";

const positive = Schema.Int.check(Schema.isGreaterThan(0));
const fileType = Schema.Literals(fileTypes);
const fileSize = positive.check(Schema.isLessThanOrEqualTo(maxFileBytes));
const optionLabels = Schema.optionalKey(Schema.Record(Schema.String, Schema.NonEmptyString));
const translation = Schema.Struct({
  label: Schema.optionalKey(Schema.NonEmptyString),
  help: Schema.optionalKey(Schema.String),
  step: Schema.optionalKey(Schema.NonEmptyString),
  optionLabels,
});
const question = {
  id: Schema.NonEmptyString,
  label: Schema.NonEmptyString,
  required: Schema.optionalKey(Schema.Boolean),
  help: Schema.optionalKey(Schema.String),
  step: Schema.optionalKey(Schema.NonEmptyString),
  showWhen: Schema.optionalKey(
    Schema.Struct({
      question: Schema.NonEmptyString,
      equals: Schema.Union([Schema.String, Schema.Boolean]),
    }),
  ),
  translations: Schema.optionalKey(Schema.Record(Schema.String, translation)),
};
const text = { ...question, maxLength: Schema.optionalKey(positive) };
const choice = { ...question, options: Schema.Array(Schema.NonEmptyString), optionLabels };

export const Question = Schema.Union([
  Schema.Struct({ ...text, control: Schema.Literal("text") }),
  Schema.Struct({ ...text, control: Schema.Literal("textarea") }),
  Schema.Struct({ ...question, control: Schema.Literal("email") }),
  Schema.Struct({ ...question, control: Schema.Literal("phone") }),
  Schema.Struct({ ...question, control: Schema.Literal("url") }),
  Schema.Struct({
    ...question,
    control: Schema.Literal("integer"),
    min: Schema.optionalKey(Schema.Int),
    max: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    ...question,
    control: Schema.Literal("number"),
    min: Schema.optionalKey(Schema.Finite),
    max: Schema.optionalKey(Schema.Finite),
  }),
  Schema.Struct({
    ...question,
    control: Schema.Literal("file"),
    accept: Schema.Array(fileType),
    maxBytes: fileSize,
  }),
  Schema.Struct({ ...question, control: Schema.Literal("date") }),
  Schema.Struct({ ...question, control: Schema.Literal("checkbox") }),
  Schema.Struct({ ...choice, control: Schema.Literal("choice") }),
  Schema.Struct({ ...choice, control: Schema.Literal("multiChoice") }),
]);
export type Question = typeof Question.Type;
type QuestionList = Schema.$Array<typeof Question>;
const questions: QuestionList = Schema.Array(Question);

export const Control = Schema.Union(Question.members.map((member) => member.fields.control));
export type Control = typeof Control.Type;

const capabilities = {
  features: Schema.optionalKey(Schema.Array(Schema.Literals(["steps", "conditions"]))),
  locales: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
};

export const FormDefinition = Schema.Struct({
  ...capabilities,
  controls: Schema.Array(Control).check(Schema.isNonEmpty()),
  required: Schema.Record(Schema.String, Control),
  initialQuestions: questions,
});
export type FormDefinition = typeof FormDefinition.Type;

export const FormsConfig = Schema.Struct({
  id: Schema.Literal("forms"),
  definitions: Schema.Record(Schema.String, FormDefinition).check(Schema.isMinProperties(1)),
  notify: Schema.optionalKey(Schema.NonEmptyString),
  webhook: Schema.optionalKey(Schema.NonEmptyString),
});
export type FormsConfig = typeof FormsConfig.Type;

export const PublishedForm = Schema.Struct({
  ...capabilities,
  revision: positive,
  questions,
});
export type PublishedForm = typeof PublishedForm.Type;

export const FormSummary = Schema.Struct({
  id: Schema.NonEmptyString,
  ...PublishedForm.fields,
  controls: FormDefinition.fields.controls,
  required: FormDefinition.fields.required,
  notification: Schema.NullOr(Schema.NonEmptyString),
  webhook: Schema.optionalKey(Schema.NonEmptyString),
  operations: Schema.optionalKey(Schema.Array(Schema.Literals(["export", "retention"]))),
});
export type FormSummary = typeof FormSummary.Type;

export const Answers = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Finite, Schema.Boolean, Schema.Array(Schema.String)]),
);
export type Answers = typeof Answers.Type;

export const SubmitInput = Schema.Struct({
  revision: positive,
  idempotencyKey: Schema.NonEmptyString,
  answers: Answers,
  locale: Schema.optionalKey(Schema.NonEmptyString),
});
export type SubmitInput = typeof SubmitInput.Type;

const conflict = Schema.Struct({ status: Schema.Literal("conflict") });
const invalid = Schema.Struct({
  status: Schema.Literal("invalid"),
  errors: Schema.Record(Schema.String, Schema.String),
});

const changed = Schema.Struct({ status: Schema.Literal("changed"), form: PublishedForm });
const forbidden = Schema.Struct({ status: Schema.Literal("forbidden") });
const attachment = {
  filename: Schema.NonEmptyString.check(
    Schema.isMaxLength(255),
    Schema.isTrimmed(),
    Schema.isPattern(/^[^/\\:\p{Cc}\p{Cf}\p{Cs}]+$/u),
  ),
  type: fileType,
  size: fileSize,
};
export const UploadInput = Schema.Struct({
  revision: positive,
  question: Schema.NonEmptyString,
  ...attachment,
});
export type UploadInput = typeof UploadInput.Type;

export const UploadResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("uploaded"), id: Schema.String.check(Schema.isUUID(4)) }),
  Schema.Struct({ status: Schema.Literal("limited") }),
  changed,
  invalid,
  forbidden,
]);
export type UploadResult = typeof UploadResult.Type;

export const SubmitResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("accepted"), receipt: Schema.NonEmptyString }),
  changed,
  invalid,
  conflict,
  forbidden,
]);
export type SubmitResult = typeof SubmitResult.Type;

export interface SiteApi {
  guest(credential?: string): Promise<string>;
  get(formId: string): Promise<Site.PublishedForm | null>;
  upload(
    formId: string,
    input: Site.UploadInput,
    request: Request,
    credential: string | undefined,
  ): Promise<Site.UploadResult>;
  submit(
    formId: string,
    input: Site.SubmitInput,
    credential: string | undefined,
  ): Promise<Site.SubmitResult>;
}

export const Draft = Schema.Struct({
  version: Schema.Natural,
  questions,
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

const submission = {
  form: Schema.NonEmptyString,
  receipt: Schema.NonEmptyString,
  revision: positive,
  answers: Answers,
  locale: Schema.optionalKey(Schema.NonEmptyString),
  submittedAt: Schema.Natural,
};
export const Submission = Schema.Struct({
  ...submission,
  questions,
});
export type Submission = typeof Submission.Type;

export const Notification = Schema.Struct({
  status: Schema.Literals(["pending", "failed", "sent"]),
  attempts: Schema.Natural,
  error: Schema.NullOr(Schema.String),
});
export type Notification = typeof Notification.Type;

const flags = { read: Schema.Boolean, archived: Schema.Boolean };

export const SubmissionDetail = Schema.Struct({
  ...Submission.fields,
  attachments: Schema.Record(Schema.String, Schema.Struct(attachment)),
  ...flags,
  notification: Schema.NullOr(Notification),
  webhook: Schema.optionalKey(Notification),
});
export type SubmissionDetail = typeof SubmissionDetail.Type;

export const Retention = Schema.Struct({
  days: Schema.NullOr(Schema.Literals([30, 90, 365])),
});
export type Retention = typeof Retention.Type;

export const InboxChange = Schema.Struct({
  read: Schema.optionalKey(Schema.Boolean),
  archived: Schema.optionalKey(Schema.Boolean),
}).check(Schema.isMinProperties(1));
export type InboxChange = typeof InboxChange.Type;

const cursor = Schema.String.check(Schema.isUUID(4));
export const InboxQuery = Schema.Struct({
  q: Schema.optionalKey(Schema.String),
  form: Schema.optionalKey(Schema.NonEmptyString),
  status: Schema.optionalKey(Schema.Literals(["active", "archived", "unread", "all"])),
  cursor: Schema.optionalKey(cursor),
});
export type InboxQuery = typeof InboxQuery.Type;

export const InboxItem = Schema.Struct({
  ...submission,
  ...flags,
  notification: Schema.NullOr(Notification.fields.status),
  webhook: Schema.optionalKey(Notification.fields.status),
});
export type InboxItem = typeof InboxItem.Type;

export const InboxPage = Schema.Struct({
  items: Schema.Array(InboxItem),
  nextCursor: Schema.NullOr(cursor),
  unread: Schema.Natural,
});
export type InboxPage = typeof InboxPage.Type;

export { initialQuestions, validateQuestions } from "./questions.ts";
