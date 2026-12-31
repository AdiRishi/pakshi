import type { SiteDefinition } from "@repo/definition";
import { day } from "@repo/definition/values";
import type { EmailPart } from "@repo/definition/wire";
import { Bucket, Call, Database, releaseIdentity, rowsOf } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { Brand } from "../changing/brand.ts";
import { composeEmail } from "../writing/compose.tsx";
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

function withoutLinks(part: EmailPart): EmailPart {
  if ("button" in part) return { text: `${part.button.label} [link omitted]` };
  if ("link" in part) return { text: `${part.link.label} [link omitted]` };
  if ("picture" in part) return { text: `${part.picture.alt} [picture omitted]` };
  if (!("text" in part) || typeof part.text === "string") return part;
  if (part.text.every((piece) => typeof piece === "string")) return part;
  return { text: part.text.map((piece) => (typeof piece === "string" ? piece : "[link omitted]")) };
}

function omissionOf({ purpose, subject, parts }: Letter, template: string | undefined) {
  if (
    purpose === "code" ||
    template?.startsWith("accounts.") ||
    template?.startsWith("staff.") ||
    parts.some((part) => "code" in part)
  )
    return "sensitive";
  if (/https?:|\/\//iu.test(subject + "\n" + plainText(parts.map(withoutLinks)))) return "links";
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
  letter: Letter,
  attempt: number,
  at: number,
  rendered: Rendered,
  { brand, template }: { brand: Brand; template: string | null },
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
    FROM email_recipients WHERE delivery = ${letter.id} RETURNING key`);
  if (!copy?.key) return;
  // The form button opens Studio, which still requires sign-in.
  const parts = letter.parts.map((part) =>
    template === "data.form" && "button" in part ? part : withoutLinks(part),
  );
  const changed = parts.some((part, index) => part !== letter.parts[index]);
  const bucket = yield* Bucket;
  const upload = Effect.promise(async () => {
    const wording = changed ? await composeEmail({ ...letter, parts }, brand) : rendered;
    const bytes = await compress(wording);
    await bucket.put(key, bytes);
    return bytes.byteLength;
  });
  const size = yield* upload.pipe(
    Effect.timeout("10 seconds"),
    Effect.catchCause(() => Effect.succeed(null)),
  );
  if (size !== null && (yield* releaseIdentity("live"))?.number === release.number) {
    const published = yield* sql`UPDATE email_copies SET state = 'available', bytes = ${size},
      omission = ${changed ? "links" : null}
      WHERE key = ${key} AND state = 'writing' AND expires_at > ${yield* Clock.currentTimeMillis}
      RETURNING key`;
    if (published.length) return;
  }
  yield* sql`UPDATE email_copies SET state = 'failed', key = NULL WHERE key = ${key} AND state = 'writing'`;
}, Effect.ignoreCause());
