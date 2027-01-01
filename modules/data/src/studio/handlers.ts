import { forPeople } from "@repo/fields";
import { defineModule, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { exportReport, runReport } from "../actions/report.ts";
import { runOnContent, runOnRecord } from "../actions/run.ts";
import { runTile } from "../actions/tile.ts";
import { content } from "../contract/staff/content.ts";
import { entries } from "../contract/staff/entries.ts";
import { forms } from "../contract/staff/forms.ts";
import { media } from "../contract/staff/media.ts";
import { menus } from "../contract/staff/menus.ts";
import { oldAddresses, pages } from "../contract/staff/old-addresses.ts";
import { records, reports, tiles } from "../contract/staff/records.ts";
import { studio } from "../contract/staff/site.ts";
import { openQuestions, saveQuestions } from "../forms/questions.ts";
import { openSettings, saveSettings } from "../forms/settings.ts";
import { listMenus, resetMenu, saveMenu } from "../menus/staff.ts";
import { findLeftOut, findUnfinished, startPreview } from "../previews/previews.ts";
import { audienceChoices } from "./audiences.ts";
import { choicesForContent, choicesForRecords } from "./choices.ts";
import { copyOfEntry } from "./entries/copy.ts";
import { listDeleted } from "./entries/deleted.ts";
import { listEntries } from "./entries/list.ts";
import { findEntries, titlesOfEntries } from "./entries/names.ts";
import { openEntry, openOnline, openPlanned, openVersion } from "./entries/open.ts";
import { openOverview, openTranslations } from "./entries/overview.ts";
import { putInto } from "./entries/put-into.ts";
import {
  askForReviewOfEntry,
  beforeRepeat,
  discardEntry,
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
import { approveRecord, sendRecordBack } from "./records/moderate.ts";
import { openRecord } from "./records/open.ts";
import { bringBackRecord, changeRecord, createRecord, deleteRecord } from "./records/save.ts";
import { openStudio, openStudioPage } from "./site.ts";

/** Staff read of the page that they look at, and not of code. */
const said =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E | Refusal, R>) =>
  (input: Input) =>
    Effect.mapError(run(input), (error) => (Schema.is(Refusal)(error) ? forPeople(error) : error));

/** What Studio asks about the site and its data. They have no tables, so they are parts of the module `data`. */
export const staffModules = [
  defineModule(studio, {
    migrations: [],
    handlers: {
      open: said(openStudio),
      audience_choices: said(audienceChoices),
      page: said(openStudioPage),
    },
  }),
  defineModule(oldAddresses, {
    migrations: [],
    handlers: {
      list: said(listOldAddresses),
      save: said(saveOldAddress),
      delete: said(deleteOldAddress),
    },
  }),
  defineModule(menus, {
    migrations: [],
    handlers: {
      list: said(listMenus),
      save: said(saveMenu),
      reset: said(resetMenu),
    },
  }),
  defineModule(pages, {
    migrations: [],
    handlers: {
      find: said(findPages),
    },
  }),
  defineModule(entries, {
    migrations: [],
    handlers: {
      titles: said(titlesOfEntries),
      find: said(findEntries),
    },
  }),
  defineModule(content, {
    migrations: [],
    handlers: {
      list: said(listEntries),
      overview: said(openOverview),
      translations: said(openTranslations),
      open: said(openEntry),
      save_draft: said(saveEntry),
      publish: said(publishEntry),
      unpublish: said(unpublishEntry),
      put_into: said(putInto),
      schedule: said(scheduleEntry),
      unschedule: said(unscheduleEntry),
      take_offline_at: said(takeEntryOfflineAt),
      set_published_at: said(setPublishedAtOfEntry),
      ask_review: said(askForReviewOfEntry),
      withdraw_review: said(withdrawReviewOfEntry),
      send_back: said(sendEntryBack),
      preview: said(startPreview),
      unfinished: said(findUnfinished),
      left_out: said(findLeftOut),
      versions: said(versionsOfEntry),
      online: said(openOnline),
      planned: said(openPlanned),
      discard: said(discardEntry),
      open_version: said(openVersion),
      restore_version: said(restoreEntry),
      free_address: said(freeAddressOfEntry),
      before_repeat: said(beforeRepeat),
      repeat: said(repeatEntry),
      copy: said(copyOfEntry),
      delete: said(removeEntry),
      list_deleted: said(listDeleted),
      bring_back: said(undeleteEntry),
      choices: said(choicesForContent),
      run_action: said(runOnContent),
    },
  }),
  defineModule(media, {
    migrations: [],
    handlers: {
      list: said(listMedia),
      open: said(openMedium),
      add: said(addMedia),
      change: said(changeMedium),
      replace: said(replaceMedium),
      bring_back: said(bringBackMedium),
      delete: said(deleteMedia),
    },
  }),
  defineModule(records, {
    migrations: [],
    handlers: {
      list: said(listRecords),
      open: said(openRecord),
      create: said(createRecord),
      change: said(changeRecord),
      delete: said(deleteRecord),
      bring_back: said(bringBackRecord),
      approve: said(approveRecord),
      send_back: said(sendRecordBack),
      export: said(exportRecords),
      choices: said(choicesForRecords),
      run_action: said(runOnRecord),
      questions: said(openQuestions),
      save_questions: said(saveQuestions),
    },
  }),
  defineModule(forms, {
    migrations: [],
    handlers: {
      settings: said(openSettings),
      save_settings: said(saveSettings),
    },
  }),
  defineModule(reports, {
    migrations: [],
    handlers: {
      run: said(runReport),
      export: said(exportReport),
    },
  }),
  defineModule(tiles, { migrations: [], handlers: { run: said(runTile) } }),
];
