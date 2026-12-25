import type { Files } from "@repo/files";
import {
  Refusal,
  type Call,
  type Database,
  type Events,
  type Jobs,
  type Site,
} from "@repo/runtime";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

import type { Accounts } from "../accounts.ts";
import { runReport } from "../actions/report.ts";
import { runOnContent, runOnRecord } from "../actions/run.ts";
import { DataStaffCalls } from "../contract/staff.ts";
import { openQuestions, saveQuestions } from "../forms/questions.ts";
import { startPreview } from "../previews/previews.ts";
import { freeAddress } from "../publishing/free-address.ts";
import type { Collections } from "../schema/collections.ts";
import { choicesForContent, choicesForRecords } from "./choices.ts";
import { listDeleted } from "./entries/deleted.ts";
import { listEntries } from "./entries/list.ts";
import { openEntry } from "./entries/open.ts";
import {
  publishEntry,
  removeEntry,
  restoreEntry,
  saveEntry,
  scheduleEntry,
  undeleteEntry,
  unpublishEntry,
  unscheduleEntry,
  versionsOfEntry,
} from "./entries/save.ts";
import { countNew } from "./records/count-new.ts";
import { exportRecords } from "./records/export.ts";
import { listRecords } from "./records/list.ts";
import { openRecord } from "./records/open.ts";
import {
  bringBackRecord,
  changeRecord,
  createRecord,
  deleteRecord,
  markHandled,
} from "./records/save.ts";
import { openStudio } from "./site.ts";

type Services = Database | Files | Accounts | Collections | Events | Jobs | Site;

/** The same refusal in the words of whoever clicked, without what the site's developer can do. */
const inPlainWords = ({ code, message, collection, fields, problems }: Refusal) =>
  new Refusal({
    code,
    message: problems?.length
      ? problems
          .map((one) =>
            one.language === undefined ? one.message : `${one.language}: ${one.message}`,
          )
          .join("\n")
      : message,
    ...(collection === undefined ? undefined : { collection }),
    ...(fields === undefined ? undefined : { fields }),
    ...(problems === undefined ? undefined : { problems }),
  });

export const staffHandlers = DataStaffCalls.toLayer(
  Effect.gen(function* () {
    const services = yield* Effect.context<Services>();
    const handle =
      <Input, Output>(
        run: (input: Input) => Effect.Effect<Output, Refusal | SqlError, Services | Call>,
      ) =>
      (input: Input) =>
        run(input).pipe(
          Effect.catchTags({
            SqlError: Effect.die,
            Refusal: (refusal) => Effect.fail(inPlainWords(refusal)),
          }),
          Effect.provideContext(services),
        );
    return {
      "studio.open": handle(openStudio),

      "content.list": handle(listEntries),
      "content.open": handle(openEntry),
      "content.save_draft": handle(saveEntry),
      "content.publish": handle(publishEntry),
      "content.unpublish": handle(unpublishEntry),
      "content.schedule": handle(scheduleEntry),
      "content.unschedule": handle(unscheduleEntry),
      "content.preview": handle(startPreview),
      "content.versions": handle(versionsOfEntry),
      "content.restore_version": handle(restoreEntry),
      "content.free_address": handle(freeAddress),
      "content.delete": handle(removeEntry),
      "content.list_deleted": handle(listDeleted),
      "content.bring_back": handle(undeleteEntry),
      "content.choices": handle(choicesForContent),
      "content.run_action": handle(runOnContent),

      "records.list": handle(listRecords),
      "records.open": handle(openRecord),
      "records.create": handle(createRecord),
      "records.change": handle(changeRecord),
      "records.delete": handle(deleteRecord),
      "records.bring_back": handle(bringBackRecord),
      "records.mark_handled": handle(markHandled),
      "records.count_new": handle(countNew),
      "records.export": handle(exportRecords),
      "records.choices": handle(choicesForRecords),
      "records.run_action": handle(runOnRecord),
      "records.questions": handle(openQuestions),
      "records.save_questions": handle(saveQuestions),

      "reports.run": handle(runReport),
    };
  }),
);
