import { randomUUID } from "node:crypto";

import { rewindingTable } from "@repo/definition/hosting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { readAs } from "./backup/progress.ts";
import { createRewinding, rewindDatabase } from "./backup/rewind.ts";
import { NoHistory } from "./cloudflare/errors.ts";
import { deleteFile, leaveFile, listFileKeys } from "./cloudflare/storage.ts";
import { report } from "./progress.ts";
import { openRuntime, type RuntimeClient } from "./site/asking/runtime-client.ts";
import { lookAtLiveSite } from "./site/finding/look.ts";

class RewindStopped extends Schema.TaggedError<RewindStopped, { readonly brand: unique symbol }>(
  "@repo/deploy/RewindStopped",
)("RewindStopped", { reason: Schema.String, undo: Schema.NullOr(Schema.String) }) {
  override get message() {
    const goOn = `${this.reason} The site stays closed until you run the same command again and it gets through.`;
    return this.undo === null
      ? goOn
      : `${goOn} Or bring back the records from before:\n${this.undo}`;
  }
}

interface Earlier {
  readonly at: Date;
  /**
   * What Cloudflare calls the state of that time. `null` to look for the last one that it noted by
   * then, which can be some minutes older.
   */
  readonly bookmark: string | null;
}

/** The state to come back to, and when it was. */
interface WayBack {
  readonly id: string;
  readonly at: number;
  readonly bookmark: string;
}

/**
 * What the site's bucket knows of a rewind: an empty file whose name says it all. The database can't
 * keep it, because the step back takes everything away that was written for it.
 */
const folder = "pakshi/rewind/";
const fileOf = ({ id, at, bookmark }: WayBack) => `${folder}${id}/${at}/${bookmark}`;

const findNotes = Effect.fnUntraced(function* (bucket: string) {
  const files = yield* listFileKeys(bucket, folder);
  return files.map((file): WayBack => {
    const [id = "", at, bookmark = ""] = file.slice(folder.length).split("/");
    return { id, at: Number(at), bookmark };
  });
});

const readTexts = readAs(Schema.Tuple([Schema.String]));

/**
 * What an earlier rewind left that was stopped. A note counts until the database has its ID, which it
 * gets with the last step. The site is closed before there is a note, and opened again only after the
 * note is gone. So a site that is open and has a note without its ID was stopped right after the step
 * back.
 */
const findUnfinished = Effect.fnUntraced(function* (
  { askDatabase }: RuntimeClient,
  notes: readonly WayBack[],
) {
  if (notes.length === 0) return null;
  const [rows] = yield* askDatabase([{ sql: `SELECT id FROM pakshi_restores` }]);
  const over = (yield* readTexts(rows)).flat();
  return notes.find(({ id }) => !over.includes(id)) ?? null;
});

const deleteNotes = Effect.fnUntraced(function* (bucket: string) {
  yield* Effect.forEach(yield* findNotes(bucket), (note) => deleteFile(bucket, fileOf(note)), {
    discard: true,
  });
});

/** Closes the site, and notes how to come back to its records as they are then. */
const closeSite = Effect.fnUntraced(function* (
  { askDatabase, momentNow }: RuntimeClient,
  bucket: string,
) {
  yield* deleteNotes(bucket);
  yield* askDatabase([{ sql: createRewinding }]);
  const { bookmark, at } = yield* momentNow;
  const wayBack: WayBack = { id: randomUUID(), at, bookmark };
  yield* leaveFile(bucket, fileOf(wayBack));
  return wayBack;
});

/** Opens the site again after a failure. `false` if it doesn't have today's records. */
const openAgain = Effect.fnUntraced(function* ({ askDatabase }: RuntimeClient, bucket: string) {
  const [closed] = yield* askDatabase([
    { sql: `SELECT 1 FROM sqlite_schema WHERE name = ?`, params: [rewindingTable] },
  ]);
  // Nothing has happened yet, or the step back was the last thing.
  if (!closed?.length) return (yield* findNotes(bucket)).length === 0;
  const [earlier] = yield* askDatabase([{ sql: `SELECT 1 FROM ${rewindingTable}` }]);
  if (earlier?.length) return false;
  yield* deleteNotes(bucket);
  yield* askDatabase([{ sql: `DROP TABLE ${rewindingTable}` }]);
  return true;
});

/**
 * Takes the records of a site back to an earlier time, with what Cloudflare keeps of the site's
 * database for 30 days. Gives the command that returns to those from before. It names their state,
 * because the time alone would bring back an older one, without the last bookings.
 *
 * It can stop anywhere, and then the site stays closed. The next rewind begins with the records from
 * before the one that was stopped, so nothing gets lost in between.
 */
export const rewindSite = Effect.fn("rewindSite")(function* (
  name: string,
  { at, bookmark: given }: Earlier,
) {
  const { runtime, bucket } = yield* lookAtLiveSite(name);
  const open = yield* openRuntime(runtime, bucket);
  const database = open();
  const bookmark = given ?? (yield* database.momentAt(at));
  if (bookmark === null) return yield* new NoHistory({ at });
  const unfinished = yield* findUnfinished(database, yield* findNotes(bucket));

  let undo: string | null = null;
  const work = Effect.gen(function* () {
    const wayBack = unfinished ?? (yield* closeSite(database, bucket));
    const command = `npx pakshi rewind ${new Date(wayBack.at).toISOString()} --bookmark ${wayBack.bookmark}`;
    undo = command;
    yield* report(`This leads back to the records of now: ${command}`);
    // Whatever the database has now is half of an earlier rewind.
    if (unfinished) yield* database.goTo(unfinished.bookmark);
    yield* rewindDatabase(open, { id: wayBack.id, at, bookmark, wayBack: wayBack.bookmark });
    // The database has its ID, so the next rewind takes away what stays here.
    yield* Effect.ignore(deleteNotes(bucket));
    return command;
  });
  const reopen = openAgain(database, bucket).pipe(Effect.orElseSucceed(() => false));
  return yield* work.pipe(
    Effect.onInterrupt(() => reopen),
    Effect.catch(
      Effect.fnUntraced(function* (error) {
        if (yield* reopen) return yield* error;
        return yield* new RewindStopped({ reason: error.message, undo });
      }),
    ),
  );
});
