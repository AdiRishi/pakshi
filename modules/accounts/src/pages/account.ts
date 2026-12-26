import { labelOf } from "@repo/definition";
import { write } from "@repo/definition/texts";
import { textIn as writtenIn, type Reason, type Stored } from "@repo/fields";
import { Call } from "@repo/module/runtime";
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
} from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { askFor, hasFiles, readAnswers, withLimits } from "../fields/asking.ts";
import { accountFields, isAsked, isShown, type AccountFields } from "../fields/kinds.ts";
import { readAnswered, type Faults } from "../fields/values.ts";
import { AccountSections } from "../hooks.ts";
import { saveAccount } from "../people/change.ts";
import { longestName } from "../people/create.ts";
import { deleteAccount } from "../people/delete.ts";
import { findSignedIn, type SignedInRow } from "../people/rows.ts";
import { endAllSessions, endSession, noSession } from "../sessions/sessions.ts";
import { missingFields } from "../sign-in/proof.ts";
import { forVisitors } from "../texts/index.ts";
import { accountRoute, type PageServices } from "./route.ts";
import { signInAddress, textIn } from "./sign-in.ts";
import { signOutPath } from "./sign-out.ts";

const accountPath = "/pakshi/account";
const deletePath = `${accountPath}/delete` as const;
const everywherePath = `${accountPath}/sign-out-everywhere` as const;

/** Deleting an account needs a sign-in as recent as this, so that a borrowed phone can't do it. */
const recentMinutes = 10;

type Answer = (
  visit: Visit,
  account: SignedInRow,
  form: FormData,
) => ReturnType<Parameters<typeof accountRoute<PageServices>>[2]>;

/** Shows a page to its owner. Anybody else signs in first and comes back. */
const forOwner = (method: "GET" | "POST", path: `/pakshi/${string}`, answer: Answer) =>
  accountRoute<PageServices>(
    method,
    path,
    Effect.fnUntraced(function* (visit, form) {
      const account = yield* Effect.orDie(findSignedIn);
      if (account) return yield* answer(visit, account, form);
      const { pages } = (yield* Call).release.definition;
      const returnTo = new URL(
        path === deletePath ? deletePath : (pages.account ?? accountPath),
        visit.url,
      ).href;
      if (visit.framed) return yield* goOn(visit, signInAddress(returnTo));
      const signIn = new URL(pages.signIn ?? signInAddress(returnTo), visit.url);
      signIn.searchParams.set("returnTo", returnTo);
      return yield* goOn(visit, signIn.href);
    }),
  );

const askedFields = Effect.map(Call, ({ release: { definition } }) => {
  const all = Object.entries(accountFields(definition));
  const asked: AccountFields = Object.fromEntries(all.filter(([, field]) => isAsked(field)));
  const shown: AccountFields = Object.fromEntries(all.filter(([, field]) => isShown(field)));
  return { fields: withLimits(asked), shown, timeZone: definition.timeZone };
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
  readonly nameError?: string | undefined;
}

const showAccount = Effect.fnUntraced(function* (
  visit: Visit,
  { id, email, name, fields: stored }: SignedInRow,
  { form, faults, nameError }: Tried,
) {
  const { language } = visit;
  const say = forVisitors.in(language);
  const parts = formParts(language);
  const { fields, shown, timeZone } = yield* askedFields;
  const others = yield* (yield* AccountSections).show(id, visit);
  const isWrong = faults.size > 0 || nameError !== undefined;
  const body = html`<p class="lead">${inBold(say("signedInAs", { email }), email)}</p>
    ${visit.url.searchParams.has("saved") && !isWrong && notice(say("saved"))}
    <section>
      <h2>${say("details")}</h2>
      ${formTo(
        { to: accountPath, hasFiles: hasFiles(fields) },
        parts.input({
          name: "name",
          label: say("name"),
          value: form ? textIn(form, "name") : (name ?? ""),
          error: nameError,
          optional: true,
          attributes: { autocomplete: "name", maxlength: longestName },
        }),
        askFor(fields, { parts, language, timeZone, stored, form, faults }),
        button(say("save")),
      )}
      ${showOnly(shown, stored, { timeZone, tag: visit.language.tag })}
    </section>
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

const isRecent = ({ signed_in_at }: SignedInRow) =>
  Effect.map(Clock.currentTimeMillis, (now) => now - signed_in_at < recentMinutes * 60_000);

export const accountRoutes = [
  forOwner("GET", accountPath, (visit, account) =>
    showAccount(visit, account, { form: null, faults: new Map() }),
  ),
  forOwner(
    "POST",
    accountPath,
    Effect.fnUntraced(function* (visit, account, form) {
      const say = forVisitors.in(visit.language);
      const { fields, timeZone } = yield* askedFields;
      const name = textIn(form, "name").trim();
      const nameError =
        name.length > longestName ? say("nameTooLong", { most: longestName }) : undefined;
      const { values, uploads } = readAnswers(fields, form, {
        timeZone,
        stored: account.fields,
      });
      const { stored, faults } = yield* readAnswered(fields, values, uploads);
      const left = Object.keys(missingFields(fields, { ...account.fields, ...stored })).map(
        (field): [string, Reason] => [field, { is: "required" }],
      );
      const wrong = new Map([...left, ...faults]);
      if (wrong.size || nameError !== undefined)
        return yield* showAccount(visit, account, { form, faults: wrong, nameError });
      yield* saveAccount(account.id, ({ fields: before }) =>
        Effect.succeed({ name: name || null, fields: { ...before, ...stored } }),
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
      const { payments } = (yield* Call).release.definition;
      const recent = yield* isRecent(account);
      const title = recent ? say("deleteTitle") : say("deleteAgain");
      const body = html`<p class="lead">
          ${recent ? say("deleteWhy", { email: account.email }) : say("deleteAgainWhy")}${
            recent && payments && ` ${say("deletePaid")}`
          }
        </p>
        ${formTo({ to: deletePath }, button(recent ? say("deleteYes") : say("goOn"), recent ? "danger" : "main"))}
        <div class="others"><a href="${accountPath}">${say("deleteNo")}</a></div>`;
      return yield* show(visit, { title, body });
    }),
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
      yield* Effect.orDie(endSession);
      const back = signInAddress(new URL(deletePath, visit.url).href);
      return yield* goOn(visit, back, [noSession]);
    }),
  ),
];
