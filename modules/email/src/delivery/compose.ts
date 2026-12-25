import type { SiteDefinition } from "@repo/definition";
import type { OutgoingEmail } from "@repo/definition/wire";

const entities = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
]);
const escape = (text: string) => text.replaceAll(/[&<>"]/gu, (sign) => entities.get(sign) ?? "");

/** Without the full stop or the bracket that follows an address in a sentence. */
const links = /(https?:\/\/[^\s<>"]*[^\s<>"'.,;:!?)\]])/u;

const paragraph = (text: string) => {
  const parts = text.split(links).map((part, index) => {
    const safe = escape(part);
    // `split` puts what the pattern found at every second place.
    return index % 2 ? `<a href="${safe}">${safe}</a>` : safe.replaceAll("\n", "<br>");
  });
  return `<p dir="auto" style="margin:0 0 16px;overflow-wrap:anywhere">${parts.join("")}</p>`;
};

const page = (site: string, subject: string, text: string) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<title>${escape(subject)}</title>
</head>
<body style="margin:0;padding:32px 20px">
<div style="max-width:560px;margin:0 auto;font:16px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<p dir="auto" style="margin:0 0 24px;font-size:18px;font-weight:600">${escape(site)}</p>
${text
  .split(/\n\s*\n/u)
  .map(paragraph)
  .join("\n")}
</div>
</body>
</html>`;

/** `from` is an address, or a name with an address in angle brackets. */
function sender(from: string, site: string) {
  const [, name = "", address = from] = /^(.*)<([^<>]+)>\s*$/u.exec(from) ?? [];
  return { name: name.trim() || site, address: address.trim() };
}

/** What the queue brings. */
export type SavedEmail = Pick<
  OutgoingEmail,
  "id" | "to" | "replyTo" | "unsubscribe" | "subject" | "text"
>;

/** Puts the site's name on an email and makes the HTML version. */
export function composeEmail(
  { id, to, replyTo, unsubscribe, subject, text }: SavedEmail,
  site: SiteDefinition,
  from: string,
): OutgoingEmail {
  const plain = text.replaceAll("\r\n", "\n");
  return {
    id,
    from: sender(from, site.name),
    to,
    replyTo,
    unsubscribe,
    subject,
    text: `${plain}\n\n-- \n${site.name}`,
    html: page(site.name, subject, plain),
  };
}
