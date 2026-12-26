import type { Accounts, CurrentAccount } from "@repo/accounts";
import { forPeople } from "@repo/fields";
import type { Files } from "@repo/files";
import {
  inModule,
  type Database,
  type Events,
  type Jobs,
  type Modules,
  type Site,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { exportReport, runReport } from "../actions/report.ts";
import { runOnContent, runOnRecord } from "../actions/run.ts";
import { DataStaffCalls } from "../contract/staff.ts";
import { openQuestions, saveQuestions } from "../forms/questions.ts";
import { openSettings, saveSettings } from "../forms/settings.ts";
import { listMenus, resetMenu, saveMenu } from "../menus/staff.ts";
import { findLeftOut, findUnfinished, startPreview } from "../previews/previews.ts";
import type { Collections } from "../schema/collections.ts";
import { choicesForContent, choicesForRecords } from "./choices.ts";
import { listDeleted } from "./entries/deleted.ts";
import { listEntries } from "./entries/list.ts";
import { findEntries, titlesOfEntries } from "./entries/names.ts";
import { openEntry, openVersion } from "./entries/open.ts";
import {
  askForReviewOfEntry,
  beforeRepeat,
  freeAddressOfEntry,
  publishEntry,
  removeEntry,
  repeatEntry,
  restoreEntry,
  saveEntry,
  scheduleEntry,
  sendEntryBack,
  undeleteEntry,
  unpublishEntry,
  setPublishedAtOfEntry,
  takeEntryOfflineAt,
  unscheduleEntry,
  versionsOfEntry,
  withdrawReviewOfEntry,
} from "./entries/save.ts";
import {
  addMedia,
  bringBackMedium,
  changeMedium,
  deleteMedia,
  listMedia,
  openMedium,
  replaceMedium,
} from "./media.ts";
import { deleteOldAddress, listOldAddresses, saveOldAddress } from "./old-addresses.ts";
import { findPages } from "./pages.ts";
import { exportRecords } from "./records/export.ts";
import { listRecords } from "./records/list.ts";
import { openRecord } from "./records/open.ts";
import { bringBackRecord, changeRecord, createRecord, deleteRecord } from "./records/save.ts";
import { openStudio } from "./site.ts";

type Services =
  | Database
  | Files
  | Modules
  | Accounts
  | CurrentAccount
  | Collections
  | Events
  | Jobs
  | Site;

export const staffHandlers = DataStaffCalls.toLayer(
  Effect.gen(function* () {
    const make = yield* inModule<Services>();
    const handle = <Input, Output>(run: Parameters<typeof make<Input, Output>>[0]) =>
      make((input: Input) =>
        run(input).pipe(Effect.catchTag("Refusal", (refusal) => Effect.fail(forPeople(refusal)))),
      );
    return {
      "studio.open": handle(openStudio),

      "old_addresses.list": handle(listOldAddresses),
      "old_addresses.save": handle(saveOldAddress),
      "old_addresses.delete": handle(deleteOldAddress),
      "menus.list": handle(listMenus),
      "menus.save": handle(saveMenu),
      "menus.reset": handle(resetMenu),
      "pages.find": handle(findPages),

      "entries.titles": handle(titlesOfEntries),
      "entries.find": handle(findEntries),

      "content.list": handle(listEntries),
      "content.open": handle(openEntry),
      "content.save_draft": handle(saveEntry),
      "content.publish": handle(publishEntry),
      "content.unpublish": handle(unpublishEntry),
      "content.schedule": handle(scheduleEntry),
      "content.unschedule": handle(unscheduleEntry),
      "content.take_offline_at": handle(takeEntryOfflineAt),
      "content.set_published_at": handle(setPublishedAtOfEntry),
      "content.ask_review": handle(askForReviewOfEntry),
      "content.withdraw_review": handle(withdrawReviewOfEntry),
      "content.send_back": handle(sendEntryBack),
      "content.preview": handle(startPreview),
      "content.unfinished": handle(findUnfinished),
      "content.left_out": handle(findLeftOut),
      "content.versions": handle(versionsOfEntry),
      "content.open_version": handle(openVersion),
      "content.restore_version": handle(restoreEntry),
      "content.free_address": handle(freeAddressOfEntry),
      "content.before_repeat": handle(beforeRepeat),
      "content.repeat": handle(repeatEntry),
      "content.delete": handle(removeEntry),
      "content.list_deleted": handle(listDeleted),
      "content.bring_back": handle(undeleteEntry),
      "content.choices": handle(choicesForContent),
      "content.run_action": handle(runOnContent),

      "media.list": handle(listMedia),
      "media.open": handle(openMedium),
      "media.add": handle(addMedia),
      "media.change": handle(changeMedium),
      "media.replace": handle(replaceMedium),
      "media.bring_back": handle(bringBackMedium),
      "media.delete": handle(deleteMedia),

      "records.list": handle(listRecords),
      "records.open": handle(openRecord),
      "records.create": handle(createRecord),
      "records.change": handle(changeRecord),
      "records.delete": handle(deleteRecord),
      "records.bring_back": handle(bringBackRecord),
      "records.export": handle(exportRecords),
      "records.choices": handle(choicesForRecords),
      "records.run_action": handle(runOnRecord),
      "records.questions": handle(openQuestions),
      "records.save_questions": handle(saveQuestions),
      "forms.settings": handle(openSettings),
      "forms.save_settings": handle(saveSettings),

      "reports.run": handle(runReport),
      "reports.export": handle(exportReport),
    };
  }),
);
