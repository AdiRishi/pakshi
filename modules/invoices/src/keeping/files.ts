import type { Fiscalisation } from "../contract/index.ts";
import type { Kept } from "../issuing/kept.ts";

export const folder = "invoices/";
export const revisions = ["native", "pending", "unknown", "accepted", "rejected"] as const;

export const fileOf = ({ issuedAt, id }: Pick<Kept, "issuedAt" | "id">, end: string) =>
  `${folder}${String(issuedAt).padStart(13, "0")}-${id}.${end}`;

export const copyOf = (kept: Kept, fiscal: Fiscalisation | null) =>
  fileOf(kept, `${fiscal?.status ?? "native"}.json`);

/** Each fiscal revision contains the entire document. Only the current one is needed in a backup. */
export const filesInSql = `SELECT '${folder}' || printf('%013d', issued_at) || '-' || id || '.' ||
    coalesce(fiscal ->> 'status', 'native') || '.json' AS key,
    copy_bytes AS bytes FROM invoices_documents WHERE copy_bytes IS NOT NULL
  UNION ALL SELECT '${folder}' || printf('%013d', issued_at) || '-' || id || '.pdf', pdf_bytes
    FROM invoices_documents WHERE pdf_bytes IS NOT NULL`;
