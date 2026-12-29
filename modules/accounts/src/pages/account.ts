import { labelOf } from "@repo/definition";
import { type Reader, write } from "@repo/definition/texts";
import { languageName } from "@repo/definition/values";
import { textIn as writtenIn, type Reason, type Stored } from "@repo/fields";
import { Call, tell } from "@repo/module/runtime";
import {
  button,
  form as formTo,
  formParts,
  goOn,
  hidden,
  html,
  inBold,
  leave,
  notice,
  show,
  type Visit,
  textIn,
} from "@repo/pages";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { askFor, errorOf, hasFiles, readAnswers, withLimits } from "../fields/asking.ts";
import {
  aboutFields,
  accountFields,
  allOf,
  isAsked,
  isShown,
  longestName,
  splitAbout,
  type AccountFields,
} from "../fields/kinds.ts";
import { missingFields } from "../fields/required.ts";
import { readAnswered, type Faults } from "../fields/values.ts";
import { savePerson } from "../people/change.ts";
import { deleteAccount } from "../people/delete.ts";
import { accountSettings, type SignedInRow } from "../people/rows.ts";
import { endAllSessions, noSession } from "../sessions/sessions.ts";
import { forVisitors } from "../texts/index.ts";
import { forOwner, isRecent, signInAgain } from "./owner.ts";
import { accountPath, newAddressPath, signOutPath } from "./paths.ts";

const deletePath = `${accountPath}/delete` as const;
const everywherePath = `${accountPath}/sign-out-everywhere` as const;

/** The inputs for what every person has, by the names of `aboutFields`. */
function askAbout(
  row: SignedInRow,
  { language, form, faults }: Pick<Tried, "form" | "faults"> & { readonly language: Reader },
  { languages, about }: Pick<Effect.Success<typeof askedFields>, "languages" | "about">,
) {
  const say = forVisitors.in(language);
  const parts = formParts(language);
  const inputFor = (name: "name" | "phone" | "language", label: string) => ({
    name,
    label,
    value: form ? textIn(form, name) : (row[name] ?? ""),
    error: errorOf(faults.get(name), language),
    optional: about[name].optional,
  });
  return [
    parts.input({
      ...inputFor("name", say("name")),
      attributes: { autocomplete: "name", maxlength: longestName },
    }),
    parts.input({
      ...inputFor("phone", say("phone")),
      attributes: { type: "tel", autocomplete: "tel" },
    }),
    languages.length > 1 &&
      parts.select({
        ...inputFor("language", say("emailLanguage")),
        options: languages.map((tag) => ({
          value: tag,
          label: languageName(tag, language.locale),
        })),
      }),
  ];
}

const askedFields = Effect.map(Call, ({ release: { definition } }) => {
  const all = Object.entries(accountFields(definition));
  const asked: AccountFields = Object.fromEntries(all.filter(([, field]) => isAsked(field)));
  const shown: AccountFields = Object.fromEntries(all.filter(([, field]) => isShown(field)));
  const { timeZone, languages } = definition;
  return { fields: withLimits(asked), shown, timeZone, languages, about: aboutFields(definition) };
});

/**
 * What the person sees of themselves and can't change. A reference and a file have no words here, so
 * a page of the site shows those.
 */
function showOnly(
  fields: AccountFields,
  stored: Stored,
  reading: { timeZone: string; tag: string },
) {
  const { timeZone, tag: locale } = reading;
  const rows = Object.entries(fields).flatMap(([name, field]) => {
    const text = writtenIn(name, field, stored, { timeZone, locale, nameOf: () => undefined });
    return text
      ? [
          html`<dt>${labelOf(name, field)}</dt>
            <dd>${text}</dd>`,
        ]
      : [];
  });
  return rows.length > 0 && html`<dl>${rows}</dl>`;
}

interface Tried {
  readonly form: FormData | null;
  readonly faults: Faults;
}

const showAccount = Effect.fnUntraced(function* (
  visit: Visit,
  account: SignedInRow,
  { form, faults }: Tried,
) {
  const { id, email, fields: stored } = account;
  const { language } = visit;
  const say = forVisitors.in(language);
  const parts = formParts(language);
  const { fields, shown, timeZone, languages, about } = yield* askedFields;
  const others = yield* Effect.orDie(
    tell(accounts, "section", { account: id, language: language.tag }),
  );
  const { signInWith } = yield* Effect.orDie(accountSettings);
  const isWrong = faults.size > 0;
  const body = html`<p class="lead">${inBold(say("signedInAs", { email }), email)}</p>
    ${visit.url.searchParams.has("saved") && !isWrong && notice(say("saved"))}
    <section>
      <h2>${say("details")}</h2>
      ${formTo(
        { to: accountPath, hasFiles: hasFiles(fields) },
        askAbout(account, { language, form, faults }, { languages, about }),
        askFor(fields, { parts, language, timeZone, stored, form, faults }),
        button(say("save")),
      )}
      ${showOnly(shown, stored, { timeZone, tag: visit.language.tag })}
    </section>
    ${
      signInWith.includes("email") &&
      html`<section>
        <h2>${say("email")}</h2>
        <p>${inBold(say("emailWhy", { email }), email)}</p>
        <a class="button second" href="${newAddressPath}">${say("newAddressStart")}</a>
      </section>`
    }
    ${others}
    <section>
      <h2>${say("signingOut")}</h2>
      <p>${say("everywhereWhy")}</p>
      ${formTo({ to: signOutPath }, hidden("returnTo", "/"), button(say("signOut"), "second"))}
      ${formTo({ to: everywherePath }, button(say("everywhere"), "second"))}
    </section>
    <section>
      <h2>${say("deleting")}</h2>
      <p>${say("deletingWhy")}</p>
      <a class="button danger" href="${deletePath}">${say("delete")}</a>
    </section>`;
  return yield* show(visit, {
    title: say("account"),
    status: isWrong ? 422 : 200,
    wide: true,
    body,
  });
});

export const accountRoutes = [
  forOwner("GET", accountPath, (visit, account) =>
    showAccount(visit, account, { form: null, faults: new Map() }),
  ),
  forOwner(
    "POST",
    accountPath,
    Effect.fnUntraced(function* (visit, account, form) {
      const { fields, timeZone, about } = yield* askedFields;
      const theirs = Object.fromEntries(
        Object.keys(about).flatMap((name) =>
          form.has(name) ? [[name, textIn(form, name).trim() || null] as const] : [],
        ),
      );
      const { values, uploads } = readAnswers(fields, form, {
        timeZone,
        stored: account.fields,
      });
      const all = { ...about, ...fields };
      const { stored, faults } = yield* readAnswered(all, { ...theirs, ...values }, uploads);
      const left = Object.keys(missingFields(all, { ...allOf(account), ...stored })).map(
        (field): [string, Reason] => [field, { is: "required" }],
      );
      const wrong = new Map([...left, ...faults]);
      if (wrong.size) return yield* showAccount(visit, account, { form, faults: wrong });
      const next = splitAbout(stored);
      yield* savePerson(account.id, ({ fields: before }) =>
        Effect.succeed({ ...next.about, fields: { ...before, ...next.fields } }),
      ).pipe(Effect.orDie);
      return yield* goOn(visit, `${accountPath}?saved`);
    }),
  ),
  forOwner(
    "POST",
    everywherePath,
    Effect.fnUntraced(function* (visit, { id }) {
      yield* Effect.orDie(endAllSessions(id));
      return yield* leave(visit, new URL("/", visit.url), [noSession]);
    }),
  ),
  forOwner(
    "GET",
    deletePath,
    Effect.fnUntraced(function* (visit, account) {
      const say = forVisitors.in(visit.language);
      const { payments, shop } = (yield* Call).release.definition;
      const recent = yield* isRecent(account);
      const title = recent ? say("deleteTitle") : say("deleteAgain");
      const explanation = recent
        ? [
            say("deleteWhy", { email: account.email }),
            ...(shop ? [say("deleteOrders")] : []),
            ...(payments ? [say("deletePaid")] : []),
            ...(shop || payments?.tax ? [say("deleteInvoices")] : []),
          ].join(" ")
        : say("deleteAgainWhy");
      const body = html`<p class="lead">${explanation}</p>
        ${formTo({ to: deletePath }, button(recent ? say("deleteYes") : say("goOn"), recent ? "danger" : "main"))}
        <div class="others"><a href="${accountPath}">${say("deleteNo")}</a></div>`;
      return yield* show(visit, { title, body });
    }),
    deletePath,
  ),
  forOwner(
    "POST",
    deletePath,
    Effect.fnUntraced(function* (visit, account) {
      if (yield* isRecent(account)) {
        const say = forVisitors.in(visit.language);
        return yield* deleteAccount(account.id).pipe(
          Effect.andThen(leave(visit, new URL("/", visit.url), [noSession])),
          Effect.catchTag("Refusal", ({ message, says = message }) =>
            show(visit, {
              title: say("deleting"),
              status: 409,
              body: html`${notice(write(says, visit.language), true)}
                <div class="others"><a href="${accountPath}">${say("deleteNo")}</a></div>`,
            }),
          ),
          Effect.orDie,
        );
      }
      return yield* signInAgain(visit, deletePath);
    }),
    deletePath,
  ),
];
