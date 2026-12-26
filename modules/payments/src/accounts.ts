import { Jobs, readerFor } from "@repo/module/runtime";
import { html } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Books } from "./books/books.ts";
import { sweepJob } from "./jobs.ts";
import { writingFor } from "./page/look.ts";
import { manageUrl } from "./starting/addresses.ts";
import { forStaff } from "./texts/staff/index.ts";

interface Moved {
  readonly guest: string;
  readonly account: string;
  readonly email: string;
}
/**
 * What a browser bought before somebody signed in belongs to their account from then on. A computer
 * can have several users, so what somebody bought with another address stays theirs.
 */
export const moveBooks = Effect.fnUntraced(function* ({ guest, account, email }: Moved) {
  const { sql, payments, subscriptions } = yield* Books;
  const theirs = sql`guest = ${guest} AND account_id IS NULL
    AND (buyer_email IS NULL OR lower(buyer_email) = lower(${email}))`;
  const moved = { accountId: account, guest: null };
  yield* payments.updateAll(theirs, moved);
  yield* subscriptions.updateAll(theirs, moved);
});

/**
 * Their subscriptions are over, and nobody can pay what is open. The books stay as they are. The job
 * does the rest, as for a record that goes.
 */
export const closeBooks = Effect.fnUntraced(function* ({ account }: { readonly account: string }) {
  const { sql, payments, subscriptions, attempts } = yield* Books;
  const now = yield* Clock.currentTimeMillis;
  const running = sql`account_id = ${account} AND state IN ('active', 'waiting')`;
  const next = sql`SELECT next_payment FROM payments_subscriptions WHERE ${running}`;
  yield* payments.closeAll(sql`account_id = ${account} AND state = 'open'`, "account_deleted");
  yield* payments.closeAll(
    sql`state IN ('waiting', 'processing') AND id IN (${next})`,
    "not_needed",
  );
  yield* attempts.updateAll(sql`look_at > ${now} AND payment_id IN (${next})`, { lookAt: now });
  yield* subscriptions.endAll(running, "removed", now);
  yield* yield* (yield* Jobs).save(sweepJob, {}, { key: "soon" });
});

/** What they paid and what they subscribed to, for the account page. */
export const showBooks = Effect.fnUntraced(function* ({
  account,
  language,
}: {
  readonly account: string;
  readonly language: string;
}) {
  const books = yield* Books;
  const { sql } = books;
  const { say, money, date } = yield* writingFor({ language: yield* readerFor(language) });
  const { items: payments } = yield* books.payments.page(
    sql`account_id = ${account} AND state IN ('paid', 'processing') AND amount > 0`,
    50,
  );
  const plans = yield* books.subscriptions.find(sql`account_id = ${account}
    AND state IN ('active', 'waiting') AND replaced_by IS NULL`);
  const planLines = yield* Effect.forEach(plans, (one) =>
    Effect.map(
      manageUrl(one),
      (url) =>
        html`<p>
          <strong>${one.title}</strong>,
          ${say("price", { amount: money(one.price, one.currency), every: say(one.every) })}
          ${one.renews ? say("lasts", { day: date(one.paidUntil) }) : say("off", { day: date(one.paidUntil) })}
          <a href="${url}" target="_top">${say("manage")}</a>
        </p>`,
    ),
  );
  return [
    ...(plans.length
      ? [
          html`<section>
            <h2>${say("plans")}</h2>
            ${planLines}
          </section>`,
        ]
      : []),
    ...(payments.length
      ? [
          html`<section>
            <h2>${say("payments")}</h2>
            ${payments.map(
              ({ title, amount, currency, paidAt, createdAt, state, refunded }) =>
                html`<p>
                  ${date(paidAt ?? createdAt)}: ${title},
                  <strong>${money(amount, currency)}</strong>${
                    state === "processing" && `, ${say("processing")}`
                  }${refunded > 0 && `, ${say("refunded", { amount: money(refunded, currency) })}`}
                </p>`,
            )}
          </section>`,
        ]
      : []),
  ];
});

/** Somebody who has paid or subscribed sees it on their account page. */
export const whatTheyPaid = Effect.fnUntraced(function* ({
  account,
}: {
  readonly account: string;
}) {
  const { sql } = yield* Books;
  const found =
    yield* sql`SELECT 1 WHERE EXISTS (SELECT 1 FROM payments WHERE account_id = ${account})
    OR EXISTS (SELECT 1 FROM payments_subscriptions WHERE account_id = ${account})`;
  return found.length
    ? [{ needs: "payments.read" as const, label: forStaff.said("opens.payments") }]
    : [];
});
