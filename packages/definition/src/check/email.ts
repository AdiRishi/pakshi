import { replyAddress, replyFields } from "../fields/fields.ts";
import type { CollectionDefinition, SiteDefinition } from "../site/site.ts";
import type { Value } from "../texts/said.ts";
import type { SiteEmailMessage } from "../wire/email.ts";

/** The first braces that hold no value of this email. Its reader would see them as they are. */
export const strayBraces = (text: string, labels: Readonly<Record<string, Value>>) =>
  /\{[^{}]*\}?|\}/u.exec(
    text.replaceAll(/\{(\w+)\}/gu, (whole, name: string) =>
      Object.hasOwn(labels, name) ? "" : whole,
    ),
  )?.[0];

export function checkReply(
  name: string,
  { made, reply, fields }: CollectionDefinition,
  { email }: Pick<SiteDefinition, "email">,
) {
  if (reply === undefined) return [];
  const path = `${name}.reply`;
  if (made !== "form") return [`Only a form can send a reply. Remove ${path}.`];
  const messages = email?.messages ?? {};
  const message = Object.hasOwn(messages, reply) ? messages[reply] : undefined;
  if (!message) return [`${path} names "${reply}". Declare it in email.messages.`];
  const problems: string[] = [];
  if (replyAddress(fields) === undefined)
    problems.push(`${path} needs a non-private email address from the visitor.`);
  if (message.layout?.some((part) => typeof part !== "string" && "table" in part))
    problems.push(`${path} cannot use "${reply}". A visitor cannot supply an email total.`);
  const available = replyFields(fields);
  for (const [key, sample] of Object.entries(message.example)) {
    const field = available[key];
    if (!Object.hasOwn(available, key) || !field)
      problems.push(
        `${path} cannot use "${key}" in "${reply}". Choose a short, non-private visitor answer.`,
      );
    else if ((field.kind === "number") !== (typeof sample === "number"))
      problems.push(
        `${path} needs a ${field.kind === "number" ? "number" : "string"} for email.messages.${reply}.example.${key}.`,
      );
  }
  return problems;
}

function checkLayout(
  path: string,
  { layout, editable, defaults, example }: SiteEmailMessage,
  required: string[],
) {
  if (!layout) return [];
  const problems: string[] = [];
  const words = new Set(["heading", "opening"]);
  if (editable.includes("note") || Object.values(defaults).some((copy) => copy.note !== undefined))
    words.add("note");
  const facts = new Set(required);
  for (const part of layout) {
    if (typeof part === "string") {
      if (!words.delete(part)) problems.push(`${path} has an unknown or repeated slot "${part}".`);
      continue;
    }
    for (const key of "facts" in part ? part.facts : [...part.table, part.total]) {
      if (!facts.delete(key)) problems.push(`${path} has an unknown or repeated fact "${key}".`);
      const value = example[key];
      if (typeof value === "string" && !value.trim())
        problems.push(`${path} needs a nonblank example for "${key}".`);
    }
  }
  for (const word of words) problems.push(`${path} needs a slot for "${word}".`);
  for (const key of facts) problems.push(`${path} needs the fact "${key}".`);
  return problems;
}

export function checkEmails({ email, languages }: Pick<SiteDefinition, "email" | "languages">) {
  const problems: string[] = [];
  for (const [name, message] of Object.entries(email?.messages ?? {})) {
    const path = `email.messages.${name}`;
    const { example, defaults, revision } = message;
    if (!/^[a-z][\w.-]*$/u.test(name))
      problems.push(`Choose a name such as "booking.confirmed" for ${path}.`);
    if (!Number.isSafeInteger(revision) || revision < 1)
      problems.push(`${path}.revision needs a whole number starting at 1.`);
    for (const key of Object.keys(example))
      if (!/^\w+$/u.test(key))
        problems.push(`${path}.example needs a simple name instead of "${key}".`);
    const first = defaults[languages[0]];
    const required = Object.keys(first?.facts ?? {});
    problems.push(...checkLayout(`${path}.layout`, message, required));
    if (!first) problems.push(`Add ${path}.defaults.${languages[0]} for the site's main language.`);
    for (const [language, { facts, ...texts }] of Object.entries(defaults)) {
      const at = `${path}.defaults.${language}`;
      if (!languages.includes(language)) problems.push(`${at} isn't in the site's languages.`);
      for (const [place, text] of Object.entries(texts)) {
        const stray = strayBraces(text, example);
        if (stray !== undefined)
          problems.push(`${at}.${place} has ${stray}. Use a value from example.`);
        if (!text.trim() && place !== "note") problems.push(`${at}.${place} needs some text.`);
      }
      for (const [key, label] of Object.entries(facts)) {
        if (!Object.hasOwn(example, key))
          problems.push(`${at}.facts.${key} has no value in example.`);
        if (!label.trim() || strayBraces(label, {}) !== undefined)
          problems.push(`${at}.facts.${key} needs a plain label.`);
      }
      if (
        first &&
        (Object.keys(facts).length !== required.length ||
          required.some((key) => !Object.hasOwn(facts, key)))
      )
        problems.push(`${at}.facts must include the same values as ${languages[0]}.`);
    }
  }
  return problems;
}
