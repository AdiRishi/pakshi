import type { SiteDefinition } from "@repo/definition";
import { day } from "@repo/definition/values";
import { Bucket, Call, Database, releaseIdentity, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { composeEmail } from "../writing/compose.tsx";
import { plainText } from "../writing/plain-text.ts";
import type { deliverJob } from "./jobs.ts";

export const folder = "email/copies/";
const archiveDays = (site: SiteDefinition) => (site.email ? (site.email.archiveDays ?? 31) : 0);

export const shortenRetention = Effect.fnUntraced(function* (
  site: SiteDefinition,
  before?: SiteDefinition,
) {
  const days = archiveDays(site);
  if (!before || days >= archiveDays(before)) return [];
  const { sql } = yield* Database;
  if (days === 0) return [sql<object>`DELETE FROM email_recipients`];
  return [
    sql<object>`UPDATE email_recipients SET days = ${days} WHERE days > ${days}`,
    sql<object>`UPDATE email_copies SET expires_at = captured_at + ${days * day}
      WHERE expires_at > captured_at + ${days * day}`,
  ];
});

type Letter = typeof deliverJob.payloadSchema.Type;

function omissionOf({ purpose, subject, parts }: Letter, template: string | undefined) {
  if (
    purpose === "code" ||
    template?.startsWith("accounts.") ||
    template?.startsWith("staff.") ||
    parts.some((part) => "code" in part)
  )
    return "sensitive";
  // Studio requires a signed-in reader. Other links can grant access by themselves.
  const content = template === "data.form" ? parts.filter((part) => !("button" in part)) : parts;
  if (
    content.some((part) => "button" in part || "link" in part || "picture" in part) ||
    /https?:|\/\//iu.test(subject + "\n" + plainText(content))
  )
    return "links";
  return null;
}

/** Erasure can revoke the copy before the provider or the bucket answers. */
export const rememberRecipient = Effect.fnUntraced(function* (
  sql: Database["Service"]["sql"],
  letter: Letter,
  template: string | undefined,
) {
  const days = archiveDays((yield* Call).release.definition);
  const omission = days === 0 ? "disabled" : omissionOf(letter, template);
  yield* sql`INSERT INTO email_recipients (delivery, address, days, omission)
    VALUES (${letter.id}, ${omission ? null : letter.to.toLowerCase()}, ${days}, ${omission})`;
}, Effect.ignoreCause());

type Rendered = Awaited<ReturnType<typeof composeEmail>>;

async function compress({ subject, html, text }: Rendered) {
  const body = new Blob([JSON.stringify({ subject, html, text })]).stream();
  return new Response(body.pipeThrough(new CompressionStream("gzip"))).arrayBuffer();
}

const readKey = rowsOf(Schema.Struct({ key: Schema.NullOr(Schema.String) }));

export const archive = Effect.fnUntraced(function* (
  delivery: string,
  attempt: number,
  at: number,
  rendered: Rendered,
) {
  const { sql } = yield* Database;
  const { release } = yield* Call;
  const days = archiveDays(release.definition);
  const key = folder + crypto.randomUUID();
  const [copy] = yield* readKey(sql`INSERT INTO email_copies
    (delivery, attempt, captured_at, expires_at, state, omission, key)
    SELECT delivery, ${attempt}, ${at}, ${at} + min(days, ${days}) * ${day},
      iif(omission IS NULL AND ${days} > 0, 'writing', 'omitted'),
      iif(${days} = 0, 'disabled', omission), iif(omission IS NULL AND ${days} > 0, ${key}, NULL)
    FROM email_recipients WHERE delivery = ${delivery} RETURNING key`);
  if (!copy?.key) return;
  const bucket = yield* Bucket;
  const upload = Effect.promise(async () => {
    const bytes = await compress(rendered);
    await bucket.put(key, bytes);
    return bytes.byteLength;
  });
  const size = yield* upload.pipe(
    Effect.timeout("10 seconds"),
    Effect.catchCause(() => Effect.succeed(null)),
  );
  if (size !== null && (yield* releaseIdentity("live"))?.number === release.number) {
    const published = yield* sql`UPDATE email_copies SET state = 'available', bytes = ${size}
      WHERE key = ${key} AND state = 'writing' AND expires_at > ${yield* Clock.currentTimeMillis}
      RETURNING key`;
    if (published.length) return;
  }
  yield* sql`UPDATE email_copies SET state = 'failed', key = NULL WHERE key = ${key} AND state = 'writing'`;
}, Effect.ignoreCause());
