import { directionOf } from "@repo/definition/texts";
import type { EmailPart, EmailRow, EmailText } from "@repo/definition/wire";
import { Fragment, type CSSProperties } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Img,
  Link,
  Preview,
  render,
  Section,
  Text,
} from "react-email";

import type { Brand } from "../changing/brand.ts";
import { cut } from "../cut.ts";
import { type Piece, piecesOf, plain } from "./addresses.ts";
import { type Look, pakshisLook } from "./look.ts";
import { plainText } from "./plain-text.ts";

export interface Letter {
  readonly subject: string;
  readonly parts: readonly EmailPart[];
  readonly language: string | null;
  readonly look: "site" | "pakshi";
}

interface Drawing {
  readonly look: Look;
  readonly home: string;
  readonly start: "left" | "right";
  readonly end: "left" | "right";
  readonly own: "auto" | undefined;
}

const wrap = { overflowWrap: "anywhere", wordBreak: "break-word" } as const;
const table = { tableLayout: "fixed", width: "100%" } as const;
const letters = ({ font, foreground }: Look, size = 16): CSSProperties => ({
  ...wrap,
  fontFamily: font,
  fontSize: size,
  lineHeight: 1.55,
  color: foreground,
});

function lines(value: string) {
  return value.split("\n").map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      <span dir="auto">{line}</span>
    </Fragment>
  ));
}

function show(piece: Piece, { look, home }: Drawing) {
  if (typeof piece !== "string")
    return URL.parse(piece.address)?.origin === home ? (
      <Link href={piece.address} style={{ color: look.link, textDecoration: "underline" }}>
        {piece.address}
      </Link>
    ) : (
      piece.address
    );
  return piece.split("\n").map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {line}
    </Fragment>
  ));
}

function paragraphs(text: EmailText, drawing: Drawing, style: CSSProperties) {
  const all: Piece[][] = [[]];
  for (const piece of piecesOf(text)) {
    const [same = "", ...next] = typeof piece === "string" ? piece.split(/\n\s*\n/u) : [piece];
    all.at(-1)?.push(same);
    for (const one of next) all.push([one]);
  }
  return all.map((pieces, i) => (
    <Text key={i} dir={drawing.own} style={{ ...style, margin: "0 0 12px" }}>
      {pieces.map((piece, j) => (
        <Fragment key={j}>{show(piece, drawing)}</Fragment>
      ))}
    </Text>
  ));
}

function Amount({
  row: [label, value],
  drawing: { look, start, end },
  total = false,
}: {
  row: EmailRow;
  drawing: Drawing;
  total?: boolean;
}) {
  const cell = {
    ...letters(look, total ? 18 : 16),
    fontWeight: total ? 700 : 400,
    padding: "9px 0",
    borderTop: `1px solid ${look.border}`,
  };
  return (
    <tr className="amount">
      <td align={start} valign="top" style={{ ...cell, width: "48%" }}>
        <span dir="auto">{label}</span>
      </td>
      <td align={end} valign="top" style={cell}>
        {lines(value)}
      </td>
    </tr>
  );
}

function Content({ part, drawing }: { part: EmailPart; drawing: Drawing }) {
  const { look } = drawing;
  const small = { ...letters(look, 14), color: look.mutedForeground };
  if ("heading" in part)
    return (
      <Heading
        style={{
          ...letters(look, 28),
          margin: "0 0 4px",
          fontFamily: look.headingFont,
          lineHeight: 1.2,
        }}
      >
        {part.heading}
      </Heading>
    );
  if ("text" in part) return paragraphs(part.text, drawing, letters(look));
  if ("small" in part) return paragraphs(part.small, drawing, small);
  if ("picture" in part)
    return (
      <Img
        src={part.picture.url}
        alt={part.picture.alt}
        width="508"
        style={{ width: "100%", maxWidth: 508, height: "auto", borderRadius: look.radius }}
      />
    );
  if ("button" in part)
    return (
      <Button
        href={part.button.url}
        style={{
          ...letters(look),
          padding: "14px 24px",
          boxSizing: "border-box",
          fontWeight: 600,
          color: look.primaryForeground,
          backgroundColor: look.primary,
          borderRadius: look.radius,
        }}
      >
        {part.button.label}
      </Button>
    );
  if ("link" in part)
    return (
      <Link href={part.link.url} style={{ ...letters(look), textDecoration: "underline" }}>
        {part.link.label}
      </Link>
    );
  if ("code" in part)
    return (
      <div
        dir="ltr"
        style={{
          ...letters(look, 32),
          display: "inline-block",
          padding: "14px 22px",
          backgroundColor: look.muted,
          borderRadius: look.radius,
          letterSpacing: 4,
          fontWeight: 700,
        }}
      >
        {part.code}
      </div>
    );
  if ("things" in part)
    return part.things.map(({ title, detail }, i) => (
      <Text
        key={i}
        style={{
          ...letters(look),
          margin: 0,
          padding: "9px 0",
          borderTop: `1px solid ${look.border}`,
        }}
      >
        <strong dir="auto">{title}</strong>
        {detail && (
          <>
            <br />
            <span dir="auto" style={small}>
              {detail}
            </span>
          </>
        )}
      </Text>
    ));
  if ("table" in part)
    return (
      <table role="presentation" cellPadding="0" cellSpacing="0" width="100%" style={table}>
        <tbody>
          {part.table.map((row, i) => (
            <Amount key={i} row={row} drawing={drawing} />
          ))}
          {part.total && <Amount total row={part.total} drawing={drawing} />}
        </tbody>
      </table>
    );
  return part.facts.map(([label, value], i) => (
    <Text key={i} style={{ ...letters(look), margin: "0 0 14px" }}>
      <span style={small}>{label}</span>
      <br />
      {lines(value)}
    </Text>
  ));
}

function Mark({ name, logo }: Brand) {
  if (!logo) return name;
  const scale = Math.min(1, 48 / logo.height, 220 / logo.width);
  return (
    <Img
      src={logo.url}
      alt={name}
      width={Math.round(logo.width * scale)}
      height={Math.round(logo.height * scale)}
    />
  );
}

function Message({ letter, sender }: { letter: Letter; sender: Brand }) {
  const { subject, parts, language, look: whose } = letter;
  const { name, address } = sender;
  const look = whose === "site" ? sender.look : pakshisLook;
  const lang = language ?? "und";
  const dir = language === null ? "ltr" : directionOf(language);
  const drawing: Drawing = {
    look,
    home: new URL(address).origin,
    start: dir === "rtl" ? "right" : "left",
    end: dir === "rtl" ? "left" : "right",
    own: language === null ? "auto" : undefined,
  };
  const first = parts.find((part) => "text" in part);
  const frame = { ...table, maxWidth: 560, textAlign: drawing.start };
  return (
    <Html lang={lang} dir={dir}>
      <Head>
        <meta name="viewport" content="width=device-width" />
        <meta name="color-scheme" content="light only" />
        <meta name="supported-color-schemes" content="light only" />
        <title>{subject}</title>
        <style>{`@media only screen and (max-width: 520px) {
          .amount, .amount td { display:block !important; width:auto !important }
          .amount td:first-child { padding-bottom:0 !important }
          .amount td:last-child { border-top:none !important; padding-top:0 !important }
        }`}</style>
      </Head>
      <Body
        dir={dir}
        lang={lang}
        style={{ margin: 0, padding: "20px 10px", backgroundColor: look.muted }}
      >
        {first && <Preview useTitleTag={false}>{cut(plain(first.text), 200)}</Preview>}
        <Container
          dir={dir}
          style={{
            ...frame,
            backgroundColor: look.background,
            borderRadius: look.radius,
            padding: "28px 26px 8px",
          }}
        >
          <Section style={{ ...table, paddingBottom: 24 }}>
            <Link
              href={address}
              style={{ ...letters(look, 18), fontFamily: look.headingFont, fontWeight: 700 }}
            >
              {whose === "site" ? <Mark {...sender} /> : `${name}, Studio`}
            </Link>
          </Section>
          {parts.map((part, i) => (
            <Section key={i} style={{ ...table, paddingBottom: 20 }}>
              <Content part={part} drawing={drawing} />
            </Section>
          ))}
        </Container>
        <Container dir={dir} style={{ ...frame, padding: "16px 26px" }}>
          <div style={{ ...letters(look, 13), color: look.mutedForeground }}>
            <span dir="auto">{name}</span>
            <br />
            <Link
              href={address}
              style={{ color: look.mutedForeground, textDecoration: "underline" }}
            >
              {new URL(address).host}
            </Link>
          </div>
        </Container>
      </Body>
    </Html>
  );
}

export async function composeEmail(letter: Letter, sender: Brand) {
  return {
    subject: letter.subject,
    text: `${plainText(letter.parts)}\n\n-- \n${sender.name}\n${sender.address}`,
    html: await render(<Message letter={letter} sender={sender} />),
  };
}
