import { invoiceAuthority } from "@repo/definition/wire";
import {
  nightly,
  Database,
  Refusal,
  defineModule,
  doing,
  type ExplainJob,
  type FindAttention,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { invoices } from "./contract/index.ts";
import {
  aboutCountry,
  confirmNumbers,
  listIssuers,
  needsPlace,
  removeIssuer,
  saveIssuer,
  whereItCollects,
} from "./issuers/operations.ts";
import { issuerHistory } from "./issuers/rows.ts";
import { issuerThing } from "./issuers/thing.ts";
import { catchUp, issueLater, issueLaterJob } from "./issuing/catch-up.ts";
import { correct } from "./issuing/correct.ts";
import { creditGroups, remaining } from "./issuing/going-back.ts";
import { issue } from "./issuing/issue.ts";
import { putOff } from "./issuing/owed.ts";
import { catchUpJob, keepJob, registerJob, resumeJob, tidyJob } from "./jobs.ts";
import { filesInSql } from "./keeping/files.ts";
import {
  beginRegistration,
  recordRegistration,
  registerDocument,
  resumeRegistration,
} from "./keeping/fiscal.ts";
import { keep, readySql } from "./keeping/keep.ts";
import { sameNumberJob } from "./keeping/read-back.ts";
import { asksForNumbers } from "./keeping/restores.ts";
import { tidy } from "./keeping/tidy.ts";
import { previewIssuer } from "./page/preview.ts";
import { invoiceRoutes } from "./page/routes.ts";
import { downloadAddress } from "./reading/download.ts";
import { findDocuments, listDocuments } from "./reading/list.ts";
import {
  available,
  copies,
  documentsAbout,
  forEmail,
  issuedBetween,
  showDocument,
} from "./reading/one.ts";
import { documentsThing } from "./reading/thing.ts";
import { migrations } from "./tables.ts";
import { forStaff } from "./texts/staff/index.ts";

const numberIn = Schema.decodeUnknownOption(Schema.Struct({ number: Schema.String }));

const explainJob: ExplainJob = (name, payload) => {
  const { number } = Option.getOrElse(numberIn(payload), () => ({ number: "" }));
  const needs = "payments.read";
  switch (name) {
    case keepJob._tag:
      return {
        needs,
        title: forStaff.said("job.keep", { number }),
        advice: forStaff.said("job.keepAdvice"),
      };
    case registerJob._tag:
    case resumeJob._tag:
      return {
        needs,
        title: forStaff.said("job.resume", { number }),
        advice: forStaff.said("job.resumeAdvice"),
      };
    case sameNumberJob._tag:
      return { needs, title: forStaff.said("sameNumber.title", { number }) };
    case issueLaterJob._tag:
      return { needs, title: forStaff.said("job.issue") };
    default:
      return { needs, title: forStaff.said("job.other") };
  }
};

const Owed = Schema.Struct({ count: Schema.Int, at: Schema.NullOr(Schema.Int) });

const Refused = Schema.Struct({ count: Schema.Int, at: Schema.NullOr(Schema.Int) });

/** A buyer never gets what a tax office refused. It is settled once another invoice takes its place. */
const findRefused: FindAttention<never> = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Refused,
    execute: () => sql`SELECT count(*) AS count, max(fiscal ->> 'at') AS at
      FROM invoices_documents d WHERE fiscal ->> 'status' = 'rejected' AND NOT EXISTS (
        WITH RECURSIVE replacements(number) AS (
          SELECT d.number WHERE d.kind = 'invoice'
          UNION
          SELECT i.number FROM invoices_documents i JOIN replacements r
            ON i.content ->> '$.document.corrects[0].number' = r.number
          WHERE i.kind = 'invoice' AND i.source = d.source AND i.source_id = d.source_id
        )
        SELECT 1 FROM invoices_documents WHERE number IN replacements AND ${sql.literal(readySql)}
      )`,
  });
  const { count, at } = yield* Effect.orDie(read());
  if (count === 0) return [];
  return [
    {
      section: "problem",
      needs: "payments.read",
      kind: "invoices.refused",
      title: forStaff.said("refused.title", { count }),
      detail: forStaff.said("refused.why"),
      count: null,
      at,
      by: null,
      opens: { place: "invoices", show: "held" },
    },
  ];
});

/** Money waits neither for a name nor for a number, but its invoice does. */
const findOwed: FindAttention<never> = Effect.gen(function* () {
  const { sql } = yield* Database;
  const read = SqlSchema.findOne({
    Request: Schema.Void,
    Result: Owed,
    execute: () => sql`SELECT count(*) AS count, min(asked_at) AS at FROM invoices_owed
      WHERE NOT EXISTS (SELECT 1 FROM invoices_issuers WHERE until IS NULL)`,
  });
  if (yield* Effect.orDie(asksForNumbers))
    return [
      {
        section: "problem",
        needs: "settings.edit",
        title: forStaff.said("confirm.title"),
        detail: forStaff.said("confirm.why"),
        count: null,
        at: null,
        by: null,
        opens: { place: "issuers" },
      },
    ];
  const owed = yield* Effect.orDie(read());
  if (owed.count === 0) return [];
  return [
    {
      section: "problem",
      needs: "settings.edit",
      title: forStaff.said("owed.title", { count: owed.count }),
      detail: forStaff.said("owed.why"),
      count: null,
      at: owed.at,
      by: null,
      opens: { place: "issuers" },
    },
  ];
});

/** Makes invoices and credit notes with consecutive numbers, for the shop and for payments. */
export const invoicesModule = defineModule(invoices, {
  migrations,
  installWhen: (site) => !!site.payments,
  goesLive: Effect.fnUntraced(function* (site, before) {
    const previous = before?.payments?.invoiceProvider;
    const next = site.payments?.invoiceProvider;
    if (!previous || previous.id === next?.id) return [];
    if (!next)
      return yield* new Refusal({
        code: "condition",
        message: "Keep payments.invoiceProvider to register invoices and credit notes.",
      });
    const { sql } = yield* Database;
    const [outstanding] = yield* Effect.orDie(sql`SELECT 1 FROM invoices_documents
      WHERE fiscal ->> 'authority' = ${invoiceAuthority(previous)}
        AND fiscal ->> 'status' IN ('pending', 'unknown') LIMIT 1`);
    if (outstanding)
      return yield* new Refusal({
        code: "condition",
        message: `Finish registration with ${previous.title} before changing invoice providers.`,
      });
    return [];
  }),
  handlers: {
    issue,
    request: putOff,
    credit_groups: creditGroups,
    remaining,
    available,
    correct,
    about: documentsAbout,
    copies,
    issued_between: issuedBetween,
    attach: forEmail,
    needs_place: () => needsPlace,
    collects: whereItCollects,
    begin_registration: beginRegistration,
    record_registration: recordRegistration,
    issuers: () => listIssuers,
    issuer_history: issuerHistory,
    country: aboutCountry,
    preview: previewIssuer,
    save_issuer: saveIssuer,
    confirm_numbers: confirmNumbers,
    remove_issuer: removeIssuer,
    list: listDocuments,
    get: showDocument,
    download: downloadAddress,
  },
  jobs: [
    // Each of them is tried again, for hours.
    doing(keepJob, (work) =>
      Effect.catchTag(keep(work), ["PrintFailed", "BucketDown"], Effect.die),
    ),
    doing(registerJob, registerDocument),
    doing(resumeJob, resumeRegistration),
    doing(catchUpJob, () => Effect.catchTag(catchUp, "BucketDown", Effect.die)),
    doing(issueLaterJob, issueLater),
    doing(tidyJob, () => Effect.catchTag(tidy, "BucketDown", Effect.die)),
  ],
  pages: invoiceRoutes,
  things: { issuer: issuerThing, documents: documentsThing },
  finds: findDocuments,
  attention: Effect.map(Effect.all([findOwed, findRefused]), (found) => found.flat()),
  failures: [sameNumberJob],
  explainJob,
  backup: { files: filesInSql, without: ["invoices_downloads", "invoices_expired"] },
  schedules: (site) => [nightly(tidyJob, site)],
});
