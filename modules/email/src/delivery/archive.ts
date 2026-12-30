import type { SiteDefinition } from "@repo/definition";
import { day } from "@repo/definition/values";
import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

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
