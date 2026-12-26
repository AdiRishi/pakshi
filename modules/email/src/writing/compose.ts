import type { SiteDefinition } from "@repo/definition";
import { directionOf } from "@repo/definition/texts";
import type { EmailPart, EmailRow, EmailText, OutgoingEmail } from "@repo/definition/wire";
import { Html, html, type Part } from "@repo/pages";
import * as Predicate from "effect/Predicate";

import { type Piece, piecesOf, plain } from "./addresses.ts";
import { type Look, lookOf, pakshisLook } from "./look.ts";
import { plainText } from "./plain-text.ts";

/** What stands in an email, and for whom. */
export interface Letter {
  readonly subject: string;
  readonly parts: readonly EmailPart[];
  /** What the reader reads. `null` for the site's own words, which can be in any language. */
  readonly language: string | null;
  /** Staff get emails that look like Pakshi, so that nobody takes one for an email to a customer. */
  readonly look: "site" | "pakshi";
}

/** What every part of one email has to know. */
interface Drawing {
  readonly look: Look;
  /** The origin of the site, such as "https://saanjh.example". */
  readonly home: string;
  /** Which way the email runs. Old programs know no "start" and "end". */
  readonly start: "left" | "right";
  readonly end: "left" | "right";
  /** Which way a paragraph runs, if that isn't the way of the email. */
  readonly own: "auto" | undefined;
}

function show(piece: Piece, { look, home }: Drawing) {
  if (!Predicate.isString(piece))
    return URL.parse(piece.address)?.origin === home
      ? html`<a href="${piece.address}" style="color:${look.link};text-decoration:underline"
          >${piece.address}</a
        >`
      : piece.address;
  return piece.split("\n").map((line, place) => [place > 0 && html`<br />`, line]);
}

/** An empty line starts a new one. */
function paragraphsOf(text: EmailText) {
  const all: Piece[][] = [[]];
  for (const piece of piecesOf(text)) {
    const [same = "", ...next] = Predicate.isString(piece) ? piece.split(/\n\s*\n/u) : [piece];
    all.at(-1)?.push(same);
    for (const one of next) all.push([one]);
  }
  return all;
}

const paragraphs = (text: EmailText, drawing: Drawing) =>
  paragraphsOf(text).map(
    (pieces) =>
      html`<p
        ${drawing.own && html`dir="${drawing.own}"`}
        style="margin:0 0 12px;overflow-wrap:anywhere"
      >
        ${pieces.map((piece) => show(piece, drawing))}
      </p>`,
  );

/** Tables, because Outlook on Windows lays out nothing else. */
const table = (rows: Part) =>
  html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    ${rows}
  </table>`;

/** Lines that keep their own order, so that "12 MG Road" doesn't turn around in an Arabic email. */
const lines = (value: string) =>
  value
    .split("\n")
    .map((line, place) => [place > 0 && html`<br />`, html`<span dir="auto">${line}</span>`]);

const letters = ({ font, foreground }: Look, size = 16) =>
  `font-family:${font};font-size:${size}px;line-height:1.55;color:${foreground}`;

const amounts = (rows: readonly EmailRow[], { look, start, end }: Drawing, style: string) =>
  rows.map(
    ([label, value]) =>
      html`<tr>
        <td
          align="${start}"
          valign="top"
          style="padding:9px 0;border-top:1px solid ${look.border};${style}"
        >
          ${label}
        </td>
        <td
          align="${end}"
          valign="top"
          style="padding:9px 0;border-top:1px solid ${look.border};white-space:nowrap;${style}"
        >
          ${lines(value)}
        </td>
      </tr>`,
  );

function draw(part: EmailPart, drawing: Drawing): Part {
  const { look } = drawing;
  const small = `${letters(look, 14)};color:${look.mutedForeground}`;
  if ("heading" in part)
    return html`<h1
      style="margin:0 0 4px;overflow-wrap:anywhere;font-family:${look.headingFont};font-size:28px;line-height:1.2;font-weight:700;color:${look.foreground}"
    >
      ${part.heading}
    </h1>`;
  if ("text" in part) return paragraphs(part.text, drawing);
  if ("small" in part) return html`<div style="${small}">${paragraphs(part.small, drawing)}</div>`;
  if ("picture" in part)
    return html`<img
      src="${part.picture.url}"
      alt="${part.picture.alt}"
      width="508"
      style="display:block;width:100%;max-width:508px;height:auto;border:0;border-radius:${look.radius}"
    />`;
  if ("button" in part)
    return html`<table role="presentation" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td bgcolor="${look.primary}" style="border-radius:${look.radius}">
          <a
            href="${part.button.url}"
            style="display:inline-block;overflow-wrap:anywhere;padding:14px 24px;font-family:${look.font};font-size:16px;line-height:1.3;font-weight:600;color:${look.primaryForeground};text-decoration:none"
            >${part.button.label}</a
          >
        </td>
      </tr>
    </table>`;
  if ("link" in part)
    return html`<a
      href="${part.link.url}"
      style="color:${look.foreground};text-decoration:underline"
      >${part.link.label}</a
    >`;
  if ("code" in part)
    return html`<table role="presentation" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td
          dir="ltr"
          bgcolor="${look.muted}"
          style="padding:14px 22px;font-family:${look.font};font-size:32px;line-height:1.2;font-weight:700;letter-spacing:4px;color:${look.foreground};border-radius:${look.radius}"
        >
          ${part.code}
        </td>
      </tr>
    </table>`;
  if ("things" in part)
    return table(
      part.things.map(
        ({ title, detail }) =>
          html`<tr>
            <td style="padding:9px 0;border-top:1px solid ${look.border};${letters(look)}">
              <strong dir="auto">${title}</strong
              >${detail && html`<br /><span dir="auto" style="${small}">${detail}</span>`}
            </td>
          </tr>`,
      ),
    );
  if ("table" in part)
    return table([
      amounts(part.table, drawing, letters(look)),
      part.total && amounts([part.total], drawing, `${letters(look, 18)};font-weight:700`),
    ]);
  return part.facts.map(
    ([label, value]) =>
      html`<p style="margin:0 0 14px;overflow-wrap:anywhere">
        <span style="${small}">${label}</span><br />${lines(value)}
      </p>`,
  );
}

/** What a list of emails shows behind the subject. */
const previewOf = (parts: readonly EmailPart[]) =>
  parts.flatMap((part) => ("text" in part ? [plain(part.text)] : []))[0]?.slice(0, 200);

/** Outlook on Windows takes Times for the whole email if it doesn't know the first font of a list. */
const forOutlook = new Html(
  "<!--[if mso]><style>*{font-family:Arial,sans-serif!important}</style><![endif]-->",
);

/** Whoever sends an email, as its reader sees them. */
export interface Sender {
  readonly site: SiteDefinition;
  /** Where the site is, such as "https://saanjh.example". */
  readonly address: string;
  /** A picture in place of the name, with a whole address. */
  readonly logo: { readonly url: string; readonly width: number; readonly height: number } | null;
}

const highestLogo = 48;
const widestLogo = 220;

function mark({ site, logo }: Sender) {
  if (!logo) return site.name;
  const scale = Math.min(1, highestLogo / logo.height, widestLogo / logo.width);
  return html`<img
    src="${logo.url}"
    alt="${site.name}"
    width="${Math.round(logo.width * scale)}"
    height="${Math.round(logo.height * scale)}"
    style="display:block;border:0"
  />`;
}

function design({ subject, parts, language, look: whose }: Letter, sender: Sender) {
  const { site, address } = sender;
  const look = whose === "site" ? lookOf(site) : pakshisLook;
  const direction = language === null ? "ltr" : directionOf(language);
  const isRightToLeft = direction === "rtl";
  const drawing: Drawing = {
    look,
    home: new URL(address).origin,
    start: isRightToLeft ? "right" : "left",
    end: isRightToLeft ? "left" : "right",
    own: language === null ? "auto" : undefined,
  };
  const row = (content: Part, space = 20) =>
    html`<tr>
      <td style="padding:0 0 ${space}px;${letters(look)}">${content}</td>
    </tr>`;
  const name = whose === "site" ? mark(sender) : `${site.name}, Studio`;
  return html`<!doctype html>
<html${language !== null && html` lang="${language}"`} dir="${direction}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width" />
<meta name="color-scheme" content="light only" />
<meta name="supported-color-schemes" content="light only" />
<title>${subject}</title>
${forOutlook}
</head>
<body style="margin:0;padding:0;background-color:${look.muted}">
<div style="display:none;max-height:0;overflow:hidden">${previewOf(parts)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${look.muted}"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" dir="${direction}" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${look.background}" style="max-width:560px;border-radius:${look.radius}"><tr><td align="${drawing.start}" style="padding:28px 26px 8px">
${table([
  row(
    html`<a
      href="${address}"
      style="font-family:${look.headingFont};font-size:18px;font-weight:700;color:${look.foreground};text-decoration:none"
      >${name}</a
    >`,
    24,
  ),
  parts.map((part) => row(draw(part, drawing))),
])}
</td></tr></table>
<table role="presentation" dir="${direction}" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px"><tr><td align="${drawing.start}" style="padding:16px 26px;${letters(look, 13)};color:${look.mutedForeground}"><span dir="auto">${site.name}</span><br /><a href="${address}" style="color:${look.mutedForeground};text-decoration:underline">${new URL(address).host}</a></td></tr></table>
</td></tr></table>
</body>
</html>`;
}

/** Makes the designed version of an email and the plain one. */
export const composeEmail = (
  letter: Letter,
  sender: Sender,
): Pick<OutgoingEmail, "subject" | "text" | "html"> => ({
  subject: letter.subject,
  text: `${plainText(letter.parts)}\n\n-- \n${sender.site.name}\n${sender.address}`,
  html: design(letter, sender).text,
});
