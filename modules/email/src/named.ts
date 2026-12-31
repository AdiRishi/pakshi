import type { SiteDefinition } from "@repo/definition";
import { emailLabels, emailUrl } from "@repo/definition/check";
import { readerOf, type Reader } from "@repo/definition/texts";
import type { SiteEmailMessage } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Call, Refusal, type ShownEmail } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { readOwnTexts } from "./changing/texts.ts";
import type { email } from "./contract/index.ts";
import { messageWords, type Template, writeEmail } from "./writing/write.ts";

type Named = InputOf<typeof email, "send_named">;

function template(name: string, message: SiteEmailMessage, definition: SiteDefinition) {
  const { title, when, editable, example, revision, defaults } = message;
  const first = definition.languages[0];
  const languages = definition.languages.filter((tag) => Object.hasOwn(defaults, tag));
  return {
    // Staff edits belong to one revision. A stale editor must not save into its replacement.
    id: `site.${name}@${revision}`,
    to: "visitors",
    title,
    when,
    languages,
    readerFor: (language) => readerOf(languages.includes(language) ? language : first, definition),
    canChange: editable,
    labels: emailLabels(message, first),
    texts: {},
    message,
    example: () =>
      Effect.succeed({
        content: {
          values: example,
          parts: [],
          url: message.action && new URL(message.action.exampleUrl).href,
        },
        isReal: false,
      }),
  } satisfies Template;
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
  return template(name, message, definition);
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
  const { words, values } = fill({ ...messageWords(kind.message, reader), ...own.texts }, reader);
  return writeEmail(kind, { values, parts: [], instead: words }, reader);
});

export const namedLetter = Effect.fnUntraced(function* ({
  message: name,
  values,
  actionUrl,
  language,
}: Named) {
  const kind = yield* namedTemplate(name);
  const { definition } = (yield* Call).release;
  if (!definition.languages.includes(language))
    return yield* invalid("language", "Choose a language of this site.");
  const { example, optional, action } = kind.message;
  if (!action && actionUrl !== undefined)
    return yield* invalid("actionUrl", "This message has no button.");
  const url = actionUrl === undefined ? undefined : emailUrl(actionUrl);
  if (action && !url)
    return yield* invalid("actionUrl", "Use a whole HTTPS address without a username or password.");
  for (const [key, sample] of Object.entries(example)) {
    if (optional?.includes(key) && !Object.hasOwn(values, key)) continue;
    const value = values[key];
    if (typeof value !== typeof sample || (typeof value === "string" && !value.trim()))
      return yield* invalid(`values.${key}`, `Provide a ${typeof sample} for ${key}.`);
  }
  if (Object.keys(values).some((key) => !Object.hasOwn(example, key)))
    return yield* invalid("values", "Only include values declared in the message example.");
  const reader = kind.readerFor(language);
  const own = yield* readOwnTexts(kind, reader.tag);
  return writeEmail(kind, { values, parts: [], url: url?.href }, reader, own.texts);
});
