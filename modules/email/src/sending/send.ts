import type { Permission } from "@repo/definition";
import { readerOf } from "@repo/definition/texts";
import { Files } from "@repo/files";
import { jobId } from "@repo/module/host";
import {
  Call,
  Database,
  type Site,
  hash,
  Jobs,
  Refusal,
  studioLanguage,
  log,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Statement } from "effect/sql/Statement";

import { currentBrand } from "../changing/brand.ts";
import { readOwnTexts } from "../changing/texts.ts";
import { rememberRecipient } from "../delivery/archive.ts";
import { remember } from "../delivery/history.ts";
import { deliverJob } from "../delivery/jobs.ts";
import { deliveryPictures, expiredClaim } from "../delivery/tidy.ts";
import { approvedBatchSize, Email, type NewEmail } from "../email.ts";
import { StaffAddresses } from "../staff-addresses.ts";
import { forVisitors } from "../texts/index.ts";
import { writeEmail } from "../writing/write.ts";
import { checkEmail, checkLetter, type CheckedEmail } from "./check.ts";

/** Somebody looks at the page and waits for a code. It is still tried again, and can come late. */
const notNow = new Refusal({
  code: "too_many",
  message: "The email could not be sent just now. Try again in a minute.",
  says: forVisitors.said("notNow"),
});

type Sending = Pick<
  NewEmail,
  "once" | "secret" | "attachments" | "template" | "test" | "source" | "pictures"
> & { readonly communication?: string };

interface Envelope extends Pick<Sending, "secret" | "pictures" | "template" | "test"> {
  readonly communication: string;
  readonly queued: number;
  readonly snapshot: string;
  readonly source: Sending["source"] | null;
}

interface Name {
  readonly key: string;
  readonly forgetAt: number | null;
  readonly destination?: string | null;
}

const make = Effect.gen(function* () {
  const database = yield* Database;
  const { sql, transaction } = database;
  const jobs = yield* Jobs;
  const files = yield* Files;
  const staff = yield* StaffAddresses;
  const brand = Effect.provideContext(
    currentBrand,
    yield* Effect.context<Database | Site | Files>(),
  );

  /**
   * Names an email that is sent a single time, or gives `null` for one that isn't a repeat of any.
   * `about` is all of it, because one run can send several to the same person.
   */
  const nameOf = Effect.fnUntraced(function* <About>({ once }: Sending, about: About) {
    if (typeof once === "object") return { ...once, forgetAt: null };
    if (once !== undefined) return { key: yield* hash("once", once), forgetAt: null };
    const { run } = yield* Call;
    if (run === null) return null;
    const same = yield* hash(JSON.stringify(about));
    return { key: `run:${run}:${same}`, forgetAt: (yield* Clock.currentTimeMillis) + remember };
  });

  const checkSite = Effect.gen(function* () {
    if (!(yield* Call).release.definition.email)
      return yield* new Refusal({
        code: "invalid",
        message: "This site doesn't send emails.",
        fix: 'Add email: { from: "hello@your-domain.example" } to defineSite in src/site.ts.',
      });
  });

  /** Takes the name, unless an email has it already. */
  const claim = Effect.fnUntraced(function* (
    { key, forgetAt, destination = null }: Name,
    communication: string,
  ) {
    const taken = yield* sql`INSERT INTO email_once (key, communication, forget_at, destination)
      VALUES (${key}, ${communication}, ${forgetAt}, ${destination})
      ON CONFLICT (key) DO UPDATE SET communication = excluded.communication, forget_at = excluded.forget_at
      WHERE ${expiredClaim(sql, yield* Clock.currentTimeMillis)} RETURNING key`;
    if (taken.length) return true;
    if (destination !== null) {
      const changed =
        yield* sql`SELECT 1 FROM email_once WHERE key = ${key} AND destination IS NOT ${destination}`;
      if (changed.length)
        return yield* new Refusal({
          code: "condition",
          fields: ["to"],
          message: "This message already has a different recipient for the same once key.",
        });
    }
    return false;
  });

  const enqueue = Effect.fnUntraced(function* (
    one: typeof deliverJob.payloadSchema.Type,
    envelope: Envelope,
  ) {
    const { communication, queued, snapshot, source, secret, pictures, template, test } = envelope;
    const job = secret
      ? yield* jobs.saveSecret(deliverJob, one, { to: one.to })
      : jobId(deliverJob, one.id);
    if (!secret) yield* yield* jobs.save(deliverJob, one, { key: one.id });
    yield* sql`INSERT INTO email_deliveries (id, communication, job, template, language, test, queued_at, brand)
      VALUES (${one.id}, ${communication}, ${job}, ${template ?? null}, ${one.language},
        ${Number(test ?? false)}, ${queued}, ${snapshot})`;
    if (pictures?.length)
      yield* Effect.all(files.use({ collection: deliveryPictures, id: one.id }, pictures));
    if (source)
      yield* sql`INSERT INTO email_sources (delivery, collection, record, field)
        VALUES (${one.id}, ${source.collection}, ${source.id}, ${source.field})`;
    yield* rememberRecipient(sql, one, template);
    return job;
  });

  /** Saves what goes to each person, all of it or nothing. */
  const save = Effect.fnUntraced(
    function* <About>(
      sending: Sending,
      about: About,
      letters: readonly CheckedEmail[],
      staffPermission?: Permission,
    ) {
      const { secret, attachments = [] } = sending;
      if (!letters.length) {
        yield* log.warning("Nobody of the staff gets emails, so this one has no reader");
        if (typeof sending.once !== "object") return;
      }
      const name = yield* nameOf(sending, about);
      // One job for each person, so that one bad address doesn't hold up the others.
      const deliveries = letters.map((letter): typeof deliverJob.payloadSchema.Type => ({
        id: crypto.randomUUID(),
        purpose: secret ? "code" : letter.unsubscribe === null ? "notice" : "letter",
        until: secret ? secret.until : null,
        attachments,
        ...(staffPermission && { staffPermission }),
        ...letter,
      }));
      const saved = yield* transaction(
        Effect.gen(function* () {
          const communication = sending.communication ?? crypto.randomUUID();
          if (name && !(yield* claim(name, communication))) return [];
          const queued = yield* Clock.currentTimeMillis;
          const snapshot = JSON.stringify(yield* brand);
          const record = (yield* Call).pressedBy?.record;
          const source = sending.source ?? (record && { ...record, field: null });
          const envelope = { ...sending, communication, queued, snapshot, source };
          return yield* Effect.forEach(deliveries, (one) => enqueue(one, envelope));
        }),
      );
      if (
        secret &&
        secret.isAwaited &&
        !(yield* Effect.forEach(saved, jobs.isDoneSoon)).every(Boolean)
      )
        return yield* notNow;
    },
    Effect.catchTag("SqlError", Effect.die),
  );

  // Keep empty batches so dispatch can still advance to the next one.
  const forgetPending = (gone: Statement<object>) =>
    sql<object>`UPDATE email_batches SET destinations = (
      SELECT json_group_array(json(d.value)) FROM json_each(destinations) d WHERE (${gone}) IS NOT TRUE)
      WHERE EXISTS (SELECT 1 FROM json_each(destinations) d WHERE ${gone})`;

  return Email.of({
    keepRecipient: (account, from) => [
      sql<object>`UPDATE email_recipients SET address = NULL, account_id = ${account}
        WHERE ${"address" in from ? sql`address = ${from.address}` : sql`account_id = ${from.account}`}`,
    ],
    forgetRecipients: (addresses, account) => {
      const addressed = sql`d.value ->> 'email' IN (${addresses})`;
      if (account === undefined)
        return [
          forgetPending(sql`${addressed} AND d.value ->> 'source' IS NULL`),
          sql<object>`DELETE FROM email_recipients WHERE address IN (${addresses})
            AND delivery NOT IN (SELECT delivery FROM email_sources)`,
        ];
      const recipients = sql`address IN (${addresses}) OR account_id = ${account}`;
      return [
        forgetPending(sql`${addressed} OR d.value ->> 'accountId' = ${account}`),
        sql<object>`DELETE FROM email_sources WHERE delivery IN (
          SELECT delivery FROM email_recipients WHERE ${recipients})`,
        sql<object>`DELETE FROM email_recipients WHERE ${recipients}`,
      ];
    },
    forgetSources: (collection, ids) => [
      forgetPending(sql`d.value ->> '$.source.collection' = ${collection}
        AND d.value ->> '$.source.id' IN (${ids})`),
      sql<object>`DELETE FROM email_recipients WHERE delivery IN (
        SELECT delivery FROM email_sources WHERE collection = ${collection} AND record IN (${ids}))`,
      sql<object>`DELETE FROM email_sources WHERE collection = ${collection} AND record IN (${ids})`,
    ],
    queueApproved: Effect.fn("Email.queueApproved")(
      function* ({ communication, draft, destinations }) {
        if (destinations.length > approvedBatchSize)
          return yield* new Refusal({
            code: "invalid",
            message: `Queue at most ${approvedBatchSize} approved recipients at a time.`,
          });
        yield* checkSite;
        const { subject, language, parts, pictures } = draft;
        const snapshot = JSON.stringify(draft.brand);
        const queued = yield* Clock.currentTimeMillis;
        for (const { email, accountId, source } of destinations) {
          const key = yield* hash("approved", communication, email);
          if (!(yield* claim({ key, forgetAt: null }, communication))) continue;
          yield* enqueue(
            {
              id: crypto.randomUUID(),
              purpose: "notice",
              to: email,
              approvedAccountId: accountId,
              subject,
              language,
              parts,
              look: "site",
              replyTo: null,
              unsubscribe: null,
              attachments: [],
              until: null,
            },
            { communication, queued, snapshot, source, secret: false, pictures },
          );
        }
      },
      transaction,
      Effect.catchTag("SqlError", Effect.die),
    ),
    send: Effect.fn("Email.send")(function* (email) {
      yield* checkSite;
      const { to } = email;
      if (typeof to === "string")
        return yield* save(email, email, [yield* checkEmail({ ...email, to, look: "site" })]);
      const letter = yield* checkLetter({ ...email, look: "site" });
      const readers = yield* staff.list(to.staff).pipe(Effect.orDie);
      yield* save(
        email,
        email,
        readers.map((reader) => ({ ...letter, to: reader.email })),
        to.staff,
      );
    }),
    tell: Effect.fn("Email.tell")(function* (kind, facts, { to, reader, replyTo, ...sending }) {
      yield* checkSite;
      const own = yield* readOwnTexts(kind, reader.tag).pipe(
        Effect.provideService(Database, database),
      );
      const letter = writeEmail(kind, kind.write(facts, reader), reader, own.texts);
      const checked = yield* checkEmail({ ...letter, to, replyTo, look: "site" });
      yield* save({ ...sending, template: kind.id }, [kind.id, facts, to], [checked]);
    }),
    tellStaff: Effect.fn("Email.tellStaff")(function* (
      kind,
      factsFor,
      { to, needs, otherwise, replyTo, ...sending },
    ) {
      yield* checkSite;
      const { definition } = (yield* Call).release;
      const readers = yield* (
        to === "staff" ? staff.list(needs) : Effect.map(staff.find(to), (reader) => [reader])
      ).pipe(Effect.orDie);
      const told = readers.flatMap((one) => {
        const facts = factsFor(one);
        return facts === null ? [] : [{ one, facts }];
      });
      if (readers.length && !told.length) return;
      const letters = yield* Effect.forEach(told, ({ one, facts }) => {
        const theirs = one.language ?? otherwise ?? studioLanguage(definition.languages[0]);
        const reader = readerOf(theirs, definition);
        const letter = writeEmail(kind, kind.write(facts, reader), reader);
        return checkEmail({ ...letter, to: one.email, replyTo, look: "pakshi" });
      });
      yield* save(
        { ...sending, template: kind.id },
        [kind.id, told.map(({ facts }) => facts), to],
        letters,
        to === "staff" ? needs : undefined,
      );
    }),
  });
});

export const emailServiceLayer = Layer.effect(Email, make);
