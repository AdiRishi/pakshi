import { access } from "@repo/access/contract";
import type { Accounts, CurrentAccount } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { permissionOn } from "@repo/definition";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { files } from "@repo/files/contract";
import { job } from "@repo/module/contract";
import {
  Call,
  nightly,
  lastRestore,
  answerTo,
  choosing,
  defineModule,
  doing,
  type Database,
  type Events,
  type ExplainJob,
  type Jobs,
  type Limits,
  type Module,
  type Modules,
  type Site,
  type Studio,
} from "@repo/module/runtime";
import { team } from "@repo/staff/contract";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { left, leftMany } from "./capacity/left.ts";
import { data, drafts, events, forms, menus, published } from "./contract/index.ts";
import { DeletedAsked, EntriesAsked } from "./contract/staff/content.ts";
import { RecordsAsked } from "./contract/staff/records.ts";
import { emit } from "./emit.ts";
import { formEmail } from "./forms/notice.ts";
import { notify, notifyJob } from "./forms/notify.ts";
import { questionsOf } from "./forms/questions.ts";
import { reply, replyJob } from "./forms/reply.ts";
import { formRoutes } from "./forms/routes.ts";
import { forgetAddress, formThing, thanksFor } from "./forms/settings.ts";
import { checkSender } from "./forms/spam.ts";
import { readInput } from "./input/read-input.ts";
import { sayWhy } from "./input/say-why.ts";
import { getMenu } from "./menus/get.ts";
import { menuRemarks } from "./menus/remarks.ts";
import { menuThing } from "./menus/staff.ts";
import { collectionsToRead, currentPreview } from "./previews/previews.ts";
import { onlyPreviewRoute, previewRoutes } from "./previews/routes.ts";
import { deleteDraft, getDraft, listDrafts, saveFromCode } from "./publishing/from-code.ts";
import { publishDue, publishJob } from "./publishing/schedule.ts";
import { unpublishDue, unpublishJob } from "./publishing/take-offline-at.ts";
import { get } from "./reading/get.ts";
import { count, list } from "./reading/list.ts";
import { liveTargets, refuseMissing } from "./reading/missing.ts";
import { findMoved } from "./reading/moved.ts";
import { opensFile } from "./reading/opened.ts";
import { publishedModule } from "./reading/published.ts";
import { tally } from "./reading/tally.ts";
import { forgetJob, forgetSome } from "./retaining.ts";
import { Collections } from "./schema/collections.ts";
import { foldEmails } from "./schema/emails.ts";
import { leavesBehind } from "./schema/left-behind.ts";
import { scopeMembership } from "./schema/membership.ts";
import { prepare, rememberOutgoingPaths, scopeCounts, scopeRemarks } from "./schema/prepare.ts";
import { dataMigrations } from "./schema/tables.ts";
import { sitemapRoutes } from "./sitemap/routes.ts";
import { dataAttention, findWaiting } from "./studio/attention.ts";
import { chooseDeleted } from "./studio/entries/deleted.ts";
import { chooseEntries } from "./studio/entries/list.ts";
import { findCollections } from "./studio/finds.ts";
import { staffModules } from "./studio/handlers.ts";
import { mediumThing } from "./studio/media.ts";
import { oldAddressThing } from "./studio/old-addresses.ts";
import { chooseRecords } from "./studio/records/list.ts";
import {
  collectionThing,
  copiedEntryThing,
  draftThing,
  entryThing,
  reportThing,
  recordsThing,
} from "./studio/thing.ts";
import { forStaff } from "./texts/staff/index.ts";
import { tidy } from "./tidy.ts";
import { titlesOf } from "./titles/title.ts";
import {
  claimRecords,
  copyRecords,
  eraseRecords,
  recordsOpened,
  renewLinks,
} from "./writing/for-accounts.ts";
import { approveWhatWasThere } from "./writing/moderation.ts";
import { recordsModule } from "./writing/records.ts";
import { write } from "./writing/write.ts";

const tidyJob = job("data.tidy", {});

type Services =
  | Database
  | Files
  | Modules
  | Accounts
  | CurrentAccount
  | Collections
  | Events
  | Jobs
  | Limits
  | Email
  | Site
  | Studio;

type Work = NonNullable<Module<Services>["work"]>[number];
type Explain = (collection: string) => ReturnType<ExplainJob>;

const readPlace = Schema.decodeUnknownOption(Schema.Struct({ collection: Schema.String }));
const publicationFailure =
  (title: "job.publish" | "job.unpublish"): Explain =>
  (collection) => ({
    needs: permissionOn(collection, "publish"),
    title: forStaff.said(title),
  });
const formFailure =
  (title: "job.notify" | "job.reply"): Explain =>
  (collection) => ({
    needs: permissionOn(collection, "read"),
    title: forStaff.said(title),
    advice: forStaff.said("job.notifyAdvice"),
  });
const cleanupFailure: Explain = () => ({
  needs: "settings.edit",
  title: forStaff.said("job.tidy"),
});

const jobs: [Work, Explain][] = [
  [doing(publishJob, publishDue), publicationFailure("job.publish")],
  [doing(unpublishJob, unpublishDue), publicationFailure("job.unpublish")],
  [doing(notifyJob, notify), formFailure("job.notify")],
  [doing(replyJob, reply), formFailure("job.reply")],
  [doing(tidyJob, tidy), cleanupFailure],
  [doing(forgetJob, forgetSome), cleanupFailure],
];
const explanations = new Map(jobs.map(([work, explain]) => [work.name, explain]));

/** Only what the site reads shows a preview. Whatever it writes is about what is published. */
const reading =
  <Input, Output, E, R>(run: (input: Input) => Effect.Effect<Output, E, R>) =>
  (input: Input) =>
    Effect.provideServiceEffect(run(input), Collections, collectionsToRead);

/** What the site's own code asks for. */
const siteModules = [
  defineModule(data, {
    migrations: [],
    handlers: {
      restore_id: () =>
        Effect.map(lastRestore, (last) =>
          last ? JSON.stringify([last.id, last.restored_at]) : null,
        ),
      get: reading(get),
      list: reading(list),
      count: reading(count),
      tally: reading(tally),
      left,
      left_many: leftMany,
      write,
      preview: () => currentPreview,
      find_moved: findMoved,
      read_input: readInput,
      say_why: sayWhy,
    },
  }),
  defineModule(drafts, {
    migrations: [],
    handlers: { save: saveFromCode, get: getDraft, list: listDrafts, delete: deleteDraft },
  }),
  defineModule(menus, { migrations: [], handlers: { get: reading(getMenu) } }),
  defineModule(events, { migrations: [], handlers: { emit } }),
  defineModule(forms, {
    migrations: [],
    handlers: { check_sender: checkSender, questions: questionsOf, thanks: thanksFor },
  }),
];

/** A request that publishes something waits for older reads to expire before it confirms. */
export const OnPublish = Context.Reference<() => void>("@repo/data/OnPublish", {
  defaultValue: () => () => {},
});

/** Content, singles, records and forms: everything in `data` of a site. */
export const dataModule: Module<Services> = {
  id: "data",
  migrations: dataMigrations,
  backup: {
    without: [
      "pakshi_previews",
      "pakshi_shape_check",
      "pakshi_shape_watches",
      "pakshi_shape_changes",
    ],
  },
  operations: [...siteModules, ...staffModules, recordsModule, publishedModule].flatMap(
    (one): NonNullable<Module<Services>["operations"]> => one.operations,
  ),
  work: jobs.map(([work]) => work),
  explainJob: (name, payload) => {
    const { collection } = Option.getOrElse(readPlace(payload), () => ({ collection: "" }));
    // The kernel matches the job name and payload version before asking.
    return explanations.get(name)!(collection);
  },
  answers: [
    answerTo(accounts, "claimed", claimRecords),
    answerTo(published, "changed", () => Effect.map(OnPublish, (notify) => notify())),
    answerTo(accounts, "erased", eraseRecords),
    answerTo(accounts, "copied", copyRecords),
    answerTo(accounts, "readdressed", renewLinks),
    answerTo(accounts, "opens", recordsOpened),
    answerTo(team, "left", forgetAddress),
    answerTo(team, "targets", liveTargets),
    answerTo(team, "scope_membership", ({ live, next, affected, targets }) =>
      scopeMembership(live, next, affected, targets),
    ),
    answerTo(team, "scope_counts", ({ live, next }) => scopeCounts(live, next)),
    answerTo(
      team,
      "scope_titles",
      Effect.fnUntraced(function* ({ references }) {
        const { languages } = (yield* Call).release.definition;
        return yield* titlesOf(yield* Collections.forStaff, references, languages[0]);
      }),
    ),
    answerTo(files, "opens", opensFile),
    answerTo(access, "shares", refuseMissing),
  ],
  pages: Layer.mergeAll(formRoutes, previewRoutes, sitemapRoutes),
  pagesInPreview: Layer.mergeAll(formRoutes, onlyPreviewRoute),
  prepare,
  goesLive: Effect.fnUntraced(function* (site, before) {
    yield* foldEmails(before);
    yield* approveWhatWasThere(site, before);
    return before ? yield* rememberOutgoingPaths(before) : [];
  }),
  leavesBehind,
  remarks: Effect.fnUntraced(function* (live, next) {
    return [...(yield* menuRemarks(live, next)), ...(yield* scopeRemarks(live, next))];
  }),
  finds: findCollections,
  chooses: {
    "records.list": choosing(RecordsAsked, chooseRecords),
    "content.list": choosing(EntriesAsked, chooseEntries),
    "content.list_deleted": choosing(DeletedAsked, chooseDeleted),
  },
  waits: findWaiting,
  attention: dataAttention,
  emails: [formEmail],
  things: {
    entry: entryThing,
    copied_entry: copiedEntryThing,
    draft: draftThing,
    collection: collectionThing,
    form: formThing,
    report: reportThing,
    records: recordsThing,
    medium: mediumThing,
    menu: menuThing,
    old_address: oldAddressThing,
  },
  schedules: (site) => [nightly(tidyJob, site)],
};
