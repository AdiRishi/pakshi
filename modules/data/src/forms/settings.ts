import { labelOf, permissionOn } from "@repo/definition";
import { strayBraces } from "@repo/definition/check";
import { isEmailAddress } from "@repo/definition/values";
import { namedTemplate } from "@repo/email";
import {
  Call,
  Database,
  mayDo,
  type ReadThing,
  rowsOf,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { DataInput } from "../contract/index.ts";
import type { StaffInput } from "../contract/staff.ts";
import { FormSettings } from "../contract/staff/forms.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { findForRecords } from "../studio/find.ts";
import { wholeOf } from "../studio/thing.ts";
import { forStaff } from "../texts/staff/index.ts";
import { addressField, valuesFor } from "./reply-values.ts";

type Settings = typeof FormSettings.Type;

const Kept = Schema.fromJsonString(
  Schema.Struct({
    ...FormSettings.fields,
    /** The last person who heard about it has left the team, and nobody has looked at it since. */
    lostReader: Schema.optionalKey(Schema.Boolean),
  }),
);
const writeKept = Schema.encodeSync(Kept);
const readKept = rowsOf(Schema.Struct({ settings: Kept, revision: Schema.String }));
const readEach = rowsOf(Schema.Struct({ form: Schema.String, settings: Kept }));

/** A form of which staff have said nothing follows the site. */
const none: Settings = { notify: null, thanks: {}, reply: {} };

/** What staff have decided about a form, instead of the site. */
export const settingsOf = Effect.fnUntraced(function* (form: string) {
  const { sql } = yield* Database;
  const [kept] = yield* readKept(
    sql`SELECT settings, revision FROM pakshi_form_settings WHERE form = ${form}`,
  );
  return { ...none, ...kept?.settings, revision: kept?.revision ?? null };
});

const sitesNotify = ({ definition }: Collection) => definition.notify ?? [];

/** Who gets an email about each answer: "staff", or some addresses. */
export const toldAbout = (collection: Collection, { notify }: Pick<Settings, "notify">) =>
  notify ?? sitesNotify(collection);

/** The words in the language of the visitor, or else in the first one of the site. */
export const inLanguage = Effect.fnUntraced(function* <Words>(
  words: Readonly<Record<string, Words>>,
  language: string,
) {
  const [first] = (yield* Call).release.definition.languages;
  const found = [language, first].find((one) => words[one] !== undefined);
  const said = found === undefined ? undefined : words[found];
  return found === undefined || said === undefined ? null : { language: found, words: said };
});

const strayIn = (form: Collection, { reply }: Pick<Settings, "reply">) =>
  Object.values(reply)
    .flatMap(({ subject, text }) => [subject, text])
    .flatMap((words) => strayBraces(words, valuesFor(form)) ?? []);

/**
 * The forms that need somebody to look at their settings. A release can overtake a reply: a question
 * in it is gone, or the one for the address.
 */
export const formsInNeed = Effect.gen(function* () {
  const { sql } = yield* Database;
  const collections = yield* Collections.forStaff;
  const all = yield* readEach(sql`SELECT form, settings FROM pakshi_form_settings`);
  return all.flatMap(({ form: name, settings }) => {
    const form = collections.get(name);
    if (!form) return [];
    const hasReply = form.definition.reply === undefined && Object.keys(settings.reply).length > 0;
    const isOutdated = hasReply && (!addressField(form) || strayIn(form, settings).length > 0);
    return [
      ...(settings.lostReader ? [{ form, says: "form.lostReader" } as const] : []),
      ...(isOutdated ? [{ form, says: "form.outdated" } as const] : []),
    ];
  });
});

/** Somebody who leaves the team hears no more about the forms. */
export const forgetAddress = Effect.fnUntraced(function* ({ email }: { readonly email: string }) {
  const { sql } = yield* Database;
  const all = yield* readEach(sql`SELECT form, settings FROM pakshi_form_settings`);
  for (const { form, settings } of all) {
    if (settings.notify === null || settings.notify === "staff") continue;
    const notify = settings.notify.filter((one) => one.toLowerCase() !== email.toLowerCase());
    if (notify.length === settings.notify.length) continue;
    const next = writeKept({ ...settings, notify, ...(!notify.length && { lostReader: true }) });
    yield* sql`UPDATE pakshi_form_settings SET settings = ${next},
      revision = ${crypto.randomUUID()} WHERE form = ${form}`;
  }
}, Effect.orDie);

/** What a visitor reads after they have sent a form, or `null` for what the site says. */
export const thanksFor = Effect.fnUntraced(function* ({
  form,
  language,
}: DataInput<"forms.thanks">) {
  const { thanks } = yield* settingsOf(form);
  return (yield* inLanguage(thanks, language))?.words ?? null;
});

/** A form of the site that this person may read. */
const findForm = Effect.fnUntraced(function* (name: string) {
  const { staff } = yield* Call;
  const { whole } = yield* findForRecords(name);
  if (whole.definition.made !== "form" || !mayDo(staff, permissionOn(name, "read")))
    return yield* staffRefusal("not_found", forStaff.said("collectionGone"), { collection: name });
  return whole;
});

export const openSettings = Effect.fnUntraced(function* ({
  collection: name,
}: StaffInput<"forms.settings">) {
  const form = yield* findForm(name);
  const { definition } = (yield* Call).release;
  const address = addressField(form);
  const settings = yield* settingsOf(name);
  const { reply } = form.definition;
  const message = reply === undefined ? null : yield* namedTemplate(reply);
  return {
    ...settings,
    siteReply: message && { id: message.id, title: message.title },
    stray: message ? [] : [...new Set(strayIn(form, settings))],
    sitesNotify: sitesNotify(form),
    sendsEmails: definition.email !== undefined,
    repliesTo: address ? labelOf(address.name, address.field) : null,
    values: Object.entries(valuesFor(form)).map(([value, label]) => ({ name: value, label })),
  };
});

const longest = { subject: 200, text: 5000, thanks: 2000 } as const;
/** More than any business has people for one form. */
const mostAddresses = 20;

const refuse = (says: Parameters<typeof staffRefusal>[1], field: string) =>
  staffRefusal("invalid", says, { fields: [field] });

const cleanNotify = Effect.fnUntraced(function* (notify: Settings["notify"]) {
  if (notify === null || notify === "staff") return notify;
  const addresses = [...new Set(notify.map((one) => one.trim()).filter(Boolean))];
  const wrong = addresses.find((one) => !isEmailAddress(one));
  if (wrong !== undefined)
    return yield* refuse(forStaff.said("form.address", { address: wrong }), "notify");
  if (addresses.length > mostAddresses)
    return yield* refuse(forStaff.said("form.addresses", { most: mostAddresses }), "notify");
  return addresses;
});

/** Without the languages in which nobody wrote anything. */
const cleanThanks = Effect.fnUntraced(function* (thanks: Settings["thanks"]) {
  const { languages } = (yield* Call).release.definition;
  const clean = languages.flatMap((language) => {
    const text = thanks[language]?.trim();
    return text ? [[language, text] as const] : [];
  });
  for (const [language, text] of clean)
    if (text.length > longest.thanks)
      return yield* refuse(
        forStaff.said("form.long", { most: longest.thanks }),
        `thanks/${language}`,
      );
  return Object.fromEntries(clean);
});

const cleanReply = Effect.fnUntraced(function* (form: Collection, reply: Settings["reply"]) {
  const saved = (yield* settingsOf(form.name)).reply;
  if (form.definition.reply !== undefined) {
    if (!Equal.equals(reply, saved))
      return yield* staffRefusal("condition", forStaff.said("form.siteReply"), {
        collection: form.name,
      });
    return saved;
  }
  const { languages } = (yield* Call).release.definition;
  const values = valuesFor(form);
  const clean: { [language: string]: Settings["reply"][string] } = {};
  for (const language of languages) {
    const { subject = "", text = "" } = reply[language] ?? {};
    const written = { subject: subject.trim(), text: text.trim() };
    if (!written.subject && !written.text) continue;
    for (const part of ["subject", "text"] as const) {
      const place = `reply/${language}/${part}`;
      const said = written[part];
      if (!said) return yield* refuse(forStaff.said("form.half"), place);
      if (said.length > longest[part])
        return yield* refuse(forStaff.said("form.long", { most: longest[part] }), place);
      const stray = strayBraces(said, values);
      // One that a release has overtaken doesn't keep them from saving something else.
      if (stray !== undefined && said !== saved[language]?.[part])
        return yield* refuse(forStaff.said("form.stray", { sign: stray }), place);
    }
    clean[language] = written;
  }
  const [first] = languages;
  // Whoever reads another language gets this one.
  if (Object.keys(clean).length && !clean[first])
    return yield* refuse(
      forStaff.said("form.firstLanguage", { language: { languages: [first] } }),
      `reply/${first}/subject`,
    );
  return clean;
});

export const saveSettings = Effect.fnUntraced(function* ({
  collection: name,
  revision,
  ...asked
}: StaffInput<"forms.save_settings">) {
  const { sql } = yield* Database;
  const form = yield* findForm(name);
  const settings = writeKept({
    notify: yield* cleanNotify(asked.notify),
    thanks: yield* cleanThanks(asked.thanks),
    reply: yield* cleanReply(form, asked.reply),
  });
  const next = crypto.randomUUID();
  yield* transaction(
    Effect.gen(function* () {
      if ((yield* settingsOf(name)).revision !== revision)
        return yield* staffRefusal("condition", forStaff.said("form.changed"), {
          collection: name,
        });
      yield* sql`INSERT INTO pakshi_form_settings (form, settings, revision)
        VALUES (${name}, ${settings}, ${next})
        ON CONFLICT (form) DO UPDATE SET settings = excluded.settings,
          revision = excluded.revision`;
    }),
  );
  return { revision: next };
});

/** A form for the activity log, with who hears about it and what it says to visitors. */
export const formThing: ReadThing<Database | Collections> = Effect.fnUntraced(function* ({
  collection: name,
}) {
  if (!Predicate.isString(name)) return null;
  const form = (yield* Collections.forStaff).get(name);
  if (!form) return null;
  const { notify, thanks, reply } = yield* settingsOf(name);
  const { languages } = (yield* Call).release.definition;
  const inThis = (language: string) => ({ language: { languages: [language] } });
  return {
    ...wholeOf(form),
    fields: {
      notify: {
        label: forStaff.said("log.notify"),
        value:
          notify === null
            ? { $says: forStaff.said("log.asOnSite") }
            : notify === "staff"
              ? { $says: forStaff.said("log.staff") }
              : notify.join(", "),
      },
      ...Object.fromEntries(
        languages.flatMap((language) => [
          [
            `thanks.${language}`,
            {
              label: forStaff.said("log.thanks", inThis(language)),
              value: thanks[language] ?? null,
            },
          ],
          [
            `reply.${language}`,
            {
              label: forStaff.said("log.reply", inThis(language)),
              value: reply[language] ? `${reply[language].subject}\n${reply[language].text}` : null,
            },
          ],
        ]),
      ),
    },
  };
});
