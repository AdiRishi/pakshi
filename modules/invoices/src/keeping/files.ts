import type { Kept } from "../issuing/kept.ts";

export const folder = "invoices/";

/** The time comes first, so the bucket lists documents in the order in which they were issued. */
export const fileOf = ({ issuedAt, id }: Pick<Kept, "issuedAt" | "id">, end: "json" | "pdf") =>
  `${folder}${String(issuedAt).padStart(13, "0")}-${id}.${end}`;

/** The same for a backup, which finds each file with its size. */
export const filesInSql = `SELECT '${folder}' || printf('%013d', issued_at) || '-' || id || '.json' AS key,
    copy_bytes AS bytes FROM invoices_documents WHERE copy_bytes IS NOT NULL
  UNION ALL SELECT '${folder}' || printf('%013d', issued_at) || '-' || id || '.pdf', pdf_bytes
    FROM invoices_documents WHERE pdf_bytes IS NOT NULL`;

/** Where to begin in the bucket for what was issued since. */
export const since = (time: number) => `${folder}${String(time).padStart(13, "0")}`;
