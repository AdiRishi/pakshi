import { SaidSchema } from "@repo/definition/schema";
import { saidTo } from "@repo/fields";
import { Files } from "@repo/files";
import { job } from "@repo/module/contract";
import { Call, Database, Jobs, staffRefusal, tellSoon } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { hadNoAnswer } from "../checks/ask-site.ts";
import { checkContent } from "../checks/content.ts";
import { withoutPlan } from "../schema/tables.ts";
import { forStaff } from "../texts/staff/index.ts";
import { saveAll } from "../writing/parts.ts";
import { checkedFields } from "./approval.ts";
import {
  findContent,
  findEntry,
  findRevision,
  languagesWith,
  Plan,
  unchanged,
  withPages,
  writeDraft,
  type SavedEntry,
} from "./draft.ts";
import { changesElsewhere } from "./elsewhere.ts";
import { addressesOfDraft, filesOfDraft, ownerOf } from "./files.ts";
import { finished } from "./finished.ts";
import { publish, type ToPublish } from "./publish.ts";
import { stepOf } from "./step.ts";

/** Publishes an entry whose time has come. */
export const publishJob = job("data.publish", {
  collection: Schema.String,
  id: Schema.String,
  at: Schema.Int,
  draftRevision: Schema.String,
});

const writePlan = Schema.encodeSync(Plan);

/**
 * Publishes the draft of now at a time. What somebody changes until then isn't in it, because whoever
 * plans it has read this one. It has to be finished now, so that nobody finds out at that moment that
 * something is missing.
 */
export const schedule = Effect.fn("data.schedule")(function* (
  input: ToPublish & { readonly at: Date },
) {
  const { sql } = yield* Database;
  const isUnchanged = yield* unchanged;
  const collection = yield* findContent(input.collection);
  const entry = yield* findRevision(input);
  const languages = yield* languagesWith(collection, input.languages);
  const draft = yield* withPages(entry.draft);
  const { values, guards } = yield* finished(collection, draft, languages, input);
  yield* changesElsewhere(collection, { ...input, draft, values });
  yield* checkContent(collection, { id: input.id, out: draft, values });
  const at = input.at.getTime();
  if (!(at > (yield* Clock.currentTimeMillis)))
    return yield* staffRefusal("invalid", forStaff.said("publish.timePassed"), {
      collection: collection.name,
    });
  const { collection: name, id, revision } = input;
  const job = yield* (yield* Jobs).save(
    publishJob,
    { collection: name, id, at, draftRevision: entry.draft_revision },
    { key: `${name}/${id}`, at: input.at },
  );
  const { staff, release } = yield* Call;
  const text = writeDraft(draft);
  const plan = writePlan({
    at,
    languages,
    checked: checkedFields(collection, values, release.definition.languages),
    timeZone: release.definition.timeZone,
    revision: entry.draft_revision,
    by: staff?.name ?? null,
    byId: staff?.id ?? null,
  });
  yield* saveAll([
    isUnchanged({ collection: name, id }, revision),
    ...guards,
    sql`UPDATE pakshi_entries SET plan = ${plan}, publish_problem = NULL, review = NULL,
      draft = ${text}, planned = ${text}, plan_is_old = 0,
      last_step = ${yield* stepOf("schedule")}, revision = ${crypto.randomUUID()}
      WHERE collection = ${name} AND id = ${id}`,
    ...(yield* Files).use(
      ownerOf.plan({ collection: name, id }),
      filesOfDraft(draft),
      addressesOfDraft(draft),
    ),
    job,
  ]);
});

/** Leaves it a draft after all. The job finds that nothing is planned any more. */
export const unschedule = Effect.fn("data.unschedule")(function* (name: SavedEntry) {
  const { sql } = yield* Database;
  yield* saveAll([
    (yield* unchanged)(name, name.revision),
    sql`UPDATE pakshi_entries SET ${sql.literal(withoutPlan)},
      last_step = ${yield* stepOf("unschedule")}, revision = ${crypto.randomUUID()}
      WHERE collection = ${name.collection} AND id = ${name.id}`,
    ...(yield* Files).use(ownerOf.plan(name), []),
  ]);
});

/** A job that is refused is over, and this one is tried again. */
class PlanWaits extends Schema.TaggedError<PlanWaits, { readonly brand: unique symbol }>(
  "@repo/data/PlanWaits",
)("PlanWaits", { message: Schema.String, says: SaidSchema }) {}

/** What stops it now would stop it again, so it stays a draft, and staff see the reason. */
export const publishDue = Effect.fnUntraced(function* ({
  collection,
  id,
  at,
  draftRevision,
}: typeof publishJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const files = yield* Files;
  const name = { collection, id };
  // Without it, nothing could be published, and somebody has to hear of that.
  yield* findContent(collection);
  const entry = yield* findEntry(name).pipe(Effect.catchTag("Refusal", () => Effect.undefined));
  // It was deleted, published or planned for another time. This job can also arrive twice.
  if (entry?.plan?.at !== at || entry.plan.revision !== draftRevision || !entry.planned) return;
  const { revision, plan, planned } = entry;
  yield* publish({
    ...name,
    revision,
    languages: plan.languages,
    scheduled: { plan, draft: planned },
  }).pipe(
    Effect.catchTag("Refusal", (refusal) =>
      Effect.gen(function* () {
        if (refusal.code === "condition" || hadNoAnswer(refusal)) return yield* refusal;
        yield* saveAll([
          (yield* unchanged)(name, revision),
          sql`UPDATE pakshi_entries SET ${sql.literal(withoutPlan)},
          publish_problem = ${JSON.stringify(saidTo(refusal))},
          stopped_at = ${yield* Clock.currentTimeMillis}, revision = ${crypto.randomUUID()}
          WHERE collection = ${collection} AND id = ${id}`,
          ...files.use(ownerOf.plan(name), []),
        ]);
        yield* tellSoon;
      }),
    ),
    // An autosave can race either publication or recording why it failed.
    Effect.catchTag("Refusal", (refusal) =>
      Effect.die(new PlanWaits({ message: refusal.message, says: saidTo(refusal) })),
    ),
  );
});
