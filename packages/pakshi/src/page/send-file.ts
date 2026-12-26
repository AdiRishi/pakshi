import type { Returned } from "./call.ts";

/** A file goes to the browser as one, which saves it. Everything else stays as it is. */
export function sendFile(answer: Returned): Returned {
  if (!(answer instanceof File)) return answer;
  const name = encodeURIComponent(answer.name).replaceAll("'", "%27");
  return new Response(answer, {
    headers: {
      "Content-Type": answer.type || "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${name}`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
