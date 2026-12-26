import { html, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import { Books } from "./books/books.ts";
import { together } from "./books/change.ts";
import { writingFor } from "./page/look.ts";
import { endNow } from "./renewing/over.ts";
import { manageUrl } from "./starting/addresses.ts";

/** What this module does when somebody signs in, looks at their account or deletes it. */
export const accountHooks = {
  /**
   * What a browser bought before somebody signed in belongs to their account from then on. A computer
   * can have several users, so what somebody bought with another address stays theirs.
   */
  move: Effect.fnUntraced(function* (guest: string, account: { id: string; email: string }) {
    const { sql } = yield* Books;
    return ["payments", "payments_subscriptions"].map((table) =>
      sql.unsafe<object>(
        `UPDATE ${table} SET account_id = ?, guest = NULL, version = version + 1
          WHERE guest = ? AND account_id IS NULL
            AND (buyer_email IS NULL OR lower(buyer_email) = lower(?))`,
        [account.id, guest, account.email],
      ),
    );
  }),

  /** Its subscriptions are over, and nobody can pay what is open. The books stay as they are. */
  deleted: Effect.fnUntraced(function* (accountId: string) {
    const { sql, subscriptions } = yield* Books;
    const all = yield* subscriptions.find(sql`account_id = ${accountId}
      AND state IN ('active', 'waiting')`);
    const { checks, writes } = together(
      sql`UPDATE payments SET state = 'closed', closed_because = 'account_deleted',
        version = version + 1 WHERE account_id = ${accountId} AND state = 'open'`,
      yield* Effect.forEach(all, (one) => endNow(one, "removed")),
    );
    return [...checks, ...writes];
  }),

  show: Effect.fnUntraced(function* (accountId: string, visit: Visit) {
    const books = yield* Books;
    const { sql } = books;
    const { say, money, date } = yield* writingFor(visit);
    const { items: payments } = yield* books.payments.page(
      sql`account_id = ${accountId} AND state IN ('paid', 'processing') AND amount > 0`,
      50,
    );
    const plans = yield* books.subscriptions.find(sql`account_id = ${accountId}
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
  }),
};
