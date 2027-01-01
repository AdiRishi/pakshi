import { replyAddress, replyFields } from "../fields/fields.ts";
import type { CollectionDefinition, SiteDefinition } from "../site/site.ts";
import type { Value } from "../texts/said.ts";
import { fitsFormat } from "../values/written.ts";
import { isPlainLocalhost } from "../wire/cookies.ts";
import type { SiteEmailMessage } from "../wire/email.ts";

/** Only web addresses work in an email. Local development runs on HTTP. */
export function emailUrl(written: string) {
  const url = URL.parse(written);
  if (
    !url ||
    !fitsFormat.url(written) ||
    (url.protocol !== "https:" && !isPlainLocalhost(url)) ||
    url.username ||
    url.password
  )
    return null;
  return url;
}

/** The first braces that hold no value of this email. Its reader would see them as they are. */
export const strayBraces = (text: string, labels: Readonly<Record<string, Value>>) =>
  /\{[^{}]*\}?|\}/u.exec(
    text.replaceAll(/\{(\w+)\}/gu, (whole, name: string) =>
      Object.hasOwn(labels, name) ? "" : whole,
    ),
  )?.[0];

/** Only required values can fill a placeholder in the site's or the staff's wording. */
export function emailLabels({ example, defaults, optional }: SiteEmailMessage, language: string) {
  const facts = defaults[language]?.facts ?? {};
  return Object.fromEntries(
    Object.keys(example)
      .filter((key) => !optional?.includes(key))
      .map((key) => [key, Object.hasOwn(facts, key) ? facts[key]! : key]),
  );
}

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
  if (message.action)
    problems.push(`${path} cannot use "${reply}". A visitor cannot supply a button destination.`);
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
  { layout, editable, defaults, optional, action }: SiteEmailMessage,
  keys: string[],
) {
  if (!layout) return action ? [`${path} needs a slot for "button".`] : [];
  const problems: string[] = [];
  const words = new Set(["heading", "opening"]);
  if (editable.includes("note") || Object.values(defaults).some((copy) => copy.note !== undefined))
    words.add("note");
  if (action) words.add("button");
  const facts = new Set(keys);
  for (const part of layout) {
    if (typeof part === "string") {
      if (!words.delete(part)) problems.push(`${path} has an unknown or repeated slot "${part}".`);
      continue;
    }
    if ("total" in part && optional?.includes(part.total))
      problems.push(`${path} needs a required total. Remove "${part.total}" from optional.`);
    for (const key of "facts" in part ? part.facts : [...part.table, part.total]) {
      if (!facts.delete(key)) problems.push(`${path} has an unknown or repeated fact "${key}".`);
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
    const { example, defaults, revision, action, optional = [] } = message;
    if (!/^[a-z][\w.-]*$/u.test(name))
      problems.push(`Choose a name such as "booking.confirmed" for ${path}.`);
    if (!Number.isSafeInteger(revision) || revision < 1)
      problems.push(`${path}.revision needs a whole number starting at 1.`);
    for (const key of Object.keys(example))
      if (!/^\w+$/u.test(key))
        problems.push(`${path}.example needs a simple name instead of "${key}".`);
    if (action) {
      if (emailUrl(action.exampleUrl)?.protocol !== "https:")
        problems.push(`${path}.action.exampleUrl needs a whole HTTPS address without credentials.`);
      for (const language of Object.keys(action.labels))
        if (!Object.hasOwn(defaults, language))
          problems.push(`${path}.action.labels.${language} has no matching translation.`);
    }
    const first = defaults[languages[0]];
    const keys = Object.keys(first?.facts ?? {});
    const rows = new Set(keys);
    for (const key of optional)
      if (!rows.delete(key))
        problems.push(`${path}.optional has an unknown or repeated fact "${key}".`);
    for (const key of message.layout ? keys : optional) {
      const value = example[key];
      if (typeof value === "string" && !value.trim())
        problems.push(`${path} needs a nonblank example for "${key}".`);
    }
    const labels = emailLabels(message, languages[0]);
    problems.push(...checkLayout(`${path}.layout`, message, keys));
    if (!first) problems.push(`Add ${path}.defaults.${languages[0]} for the site's main language.`);
    for (const [language, { facts, ...texts }] of Object.entries(defaults)) {
      const at = `${path}.defaults.${language}`;
      if (action) {
        const label = action.labels[language];
        if (
          !Object.hasOwn(action.labels, language) ||
          !label?.trim() ||
          strayBraces(label, {}) !== undefined ||
          /<[^>]*>|\p{Cc}/u.test(label)
        )
          problems.push(`${path}.action.labels.${language} needs a plain button label.`);
      }
      if (!languages.includes(language)) problems.push(`${at} isn't in the site's languages.`);
      for (const [place, text] of Object.entries(texts)) {
        const stray = strayBraces(text, labels);
        if (stray !== undefined)
          problems.push(`${at}.${place} has ${stray}. Use a required value from example.`);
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
        (Object.keys(facts).length !== keys.length ||
          keys.some((key) => !Object.hasOwn(facts, key)))
      )
        problems.push(`${at}.facts must include the same values as ${languages[0]}.`);
    }
  }
  return problems;
}
