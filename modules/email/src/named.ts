import type { SiteDefinition } from "@repo/definition";
import { fillIn, readerOf, type Reader } from "@repo/definition/texts";
import type { EmailRow, SiteEmailMessage } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, type EmailKind, Refusal, type ShownEmail } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { readOwnTexts } from "./changing/texts.ts";
import type { email } from "./contract/index.ts";
import { type Template, writeEmail } from "./writing/write.ts";

type Named = InputOf<typeof email, "send_named">;

function template(name: string, message: SiteEmailMessage, definition: SiteDefinition) {
  const { title, when, editable, example, revision, defaults } = message;
  const first = definition.languages[0];
  const languages = definition.languages.filter((tag) => Object.hasOwn(defaults, tag));
  const base = defaults[first]!;
  const inLanguage = (reader: Reader) => defaults[reader.tag]!;
  const write = (values: Named["values"], reader: Reader) => {
    const rows: EmailRow[] = [];
    for (const [key, label] of Object.entries(inLanguage(reader).facts)) {
      const value = values[key];
      if (value === undefined || value === "") continue;
      rows.push([label, fillIn(`{${key}}`, values, reader)]);
    }
    return { values, parts: rows.length ? [{ facts: rows }] : [] };
  };
  return {
    // Staff edits belong to one revision. A stale editor must not save into its replacement.
    id: `site.${name}@${revision}`,
    to: "visitors",
    title,
    when,
    languages,
    readerFor: (language) => readerOf(languages.includes(language) ? language : first, definition),
    canChange: editable,
    labels: { ...Object.fromEntries(Object.keys(example).map((key) => [key, key])), ...base.facts },
    texts: {},
    defaults: (reader) => {
      const { subject, heading, opening, note } = inLanguage(reader);
      return { subject, heading, opening, ...(note !== undefined && { note }) };
    },
    write,
    example: (reader) => Effect.succeed({ content: write(example, reader), isReal: false }),
  } satisfies Template & EmailKind<Named["values"]>;
}

export function siteTemplates(definition: SiteDefinition) {
  return Object.entries(definition.email?.messages ?? {}).map(([name, message]) =>
    template(name, message, definition),
  );
}

export function templatesFor<Services>(emails: () => readonly ShownEmail<Services>[]) {
  return Effect.map(Call, ({ release: { definition } }): readonly Template<Services>[] => {
    const { email, languages } = definition;
    if (!email) return [];
    return [
      ...emails()
        .filter((one) => isSent(one, definition))
        .map((one) => ({
          ...one,
          languages,
          readerFor: (language: string) => readerOf(language, definition),
        })),
      ...siteTemplates(definition),
    ];
  });
}

const isSent = ({ id, to }: Pick<ShownEmail, "id" | "to">, site: SiteDefinition) =>
  to === "visitors" &&
  Object.entries(site).some(([part, value]) => value !== undefined && id.startsWith(`${part}.`));

const invalid = (field: string, message: string) =>
  new Refusal({ code: "invalid", fields: [field], message });

export const namedTemplate = Effect.fnUntraced(function* (name: string) {
  const { definition } = (yield* Call).release;
  const messages = definition.email?.messages ?? {};
  const message = Object.hasOwn(messages, name) ? messages[name] : undefined;
  if (!message) return yield* invalid("message", "Choose a message declared in email.messages.");
  return { ...template(name, message, definition), inputs: message.example };
});

/** Form answers need filtering after staff words and defaults have been combined. */
export const writeNamedReply = Effect.fnUntraced(function* (
  name: string,
  language: string,
  fill: (
    words: Readonly<Record<string, string>>,
    reader: Reader,
  ) => {
    readonly words: Readonly<Record<string, string>>;
    readonly values: Readonly<Record<string, string>>;
  },
) {
  const kind = yield* namedTemplate(name);
  const reader = kind.readerFor(language);
  const own = yield* readOwnTexts(kind, reader.tag);
  const { words, values } = fill({ ...kind.defaults(reader), ...own.texts }, reader);
  return writeEmail(kind, { ...kind.write(values, reader), instead: words }, reader);
});

export const namedLetter = Effect.fnUntraced(function* ({
  message: name,
  values,
  language,
}: Named) {
  const kind = yield* namedTemplate(name);
  const { definition } = (yield* Call).release;
  if (!definition.languages.includes(language))
    return yield* invalid("language", "Choose a language of this site.");
  const { inputs: example } = kind;
  for (const [key, sample] of Object.entries(example)) {
    const value = values[key];
    if (typeof value !== typeof sample || (typeof value === "string" && !value.trim()))
      return yield* invalid(`values.${key}`, `Provide a ${typeof sample} for ${key}.`);
  }
  if (Object.keys(values).length !== Object.keys(example).length)
    return yield* invalid("values", "Only include values declared in the message example.");
  const reader = kind.readerFor(language);
  const own = yield* readOwnTexts(kind, reader.tag);
  return writeEmail(kind, kind.write(values, reader), reader, own.texts);
});
