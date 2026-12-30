import { CloudflareError } from "@repo/deploy/shared";

export function cloudflareDiagnostic(cause: unknown) {
  if (!(cause instanceof CloudflareError)) return "";
  const details = cause.status ? [`HTTP ${cause.status}`] : [];
  for (const code of cause.codes) details.push(`code ${code}`);
  return details.length ? ` Cloudflare returned ${details.join(", ")}.` : "";
}
