import { Jobs, keepThingsOf, readerFor } from "@repo/module/runtime";
import { html } from "@repo/pages";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { Statement } from "effect/sql/Statement";

import { Books } from "./books/books.ts";
import { sweepJob } from "./jobs.ts";
import { writingFor } from "./page/look.ts";
import { tellOrder } from "./settling/order-changed.ts";
import { manageUrl } from "./starting/addresses.ts";
import { forStaff } from "./texts/staff/index.ts";

const tables = { payment: "payments", subscription: "payments_subscriptions" } as const;

/** What staff wrote about these is about the person from now on. */
const keepBooksOf = Effect.fnUntraced(function* (account: string) {
  const { sql } = yield* Books;
  for (const kind of ["payment", "subscription"] as const) {
    const ids = sql<object>`SELECT id FROM ${sql(tables[kind])} WHERE account_id = ${account}`;
    for (const statement of yield* keepThingsOf(account, { kind, ids })) yield* statement;
  }
});

interface Moved {
  /** `null` in a browser that has bought nothing yet. */
  readonly guest: string | null;
  readonly account: string;
  readonly email: string;
}
/**
 * What a browser bought before somebody signed in belongs to their account from then on. A computer
 * can have several users, so what somebody bought with another address stays theirs. A bill that the
 * business wrote to this address is theirs in any browser.
 */
export const moveBooks = Effect.fnUntraced(function* ({ guest, account, email }: Moved) {
  const { sql, payments, subscriptions } = yield* Books;
  const isMine = (address: Statement<object>) => sql`lower(${address}) = lower(${email})`;
  const moved = { accountId: account, guest: null };
  const ofGuest = sql`payer ->> 'guest' = ${guest}`;
  // Until the money is there, only the attempt has the address that they typed.
  const typed = sql`(SELECT payer ->> 'email' FROM payments_attempts a
    WHERE a.payment_id = payments.id ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1)`;
  // Whoever starts or pays something with an address that they typed has a browser. Without one, the
  // business wrote it.
  yield* payments.updateAll(
    sql`guest = ${guest} AND account_id IS NULL
      AND ${isMine(sql`coalesce(buyer_email, ${typed}, ${email})`)}`,
    moved,
  );
  yield* payments.updateAll(
    sql`${isMine(sql`buyer_email`)} AND account_id IS NULL AND guest IS NULL`,
    moved,
  );
  yield* subscriptions.updateAll(
    sql`guest = ${guest} AND account_id IS NULL AND ${isMine(sql`coalesce(buyer_email, ${email})`)}`,
    moved,
  );
  yield* keepBooksOf(account);
  // Whoever pays what names somebody else types no address. They keep finding it once they have paid. A
  // new plan is theirs, so until its money is there it waits for the browser that agreed.
  yield* sql`UPDATE payments_attempts
    SET payer = json_set(payer, '$.accountId', ${account}, '$.guest', NULL, '$.email', ${email})
    WHERE ${ofGuest} AND (${isMine(sql`payer ->> 'email'`)} OR (payer ->> 'email' IS NULL
      AND (state = 'paid' OR (state = 'processing' AND payment_id IN
        (SELECT id FROM payments WHERE every IS NULL OR renewal = 1)))))`;
});

interface Owner {
  readonly account: string;
  readonly proven: string | null;
}
/**
 * What belongs to a person: what their account paid, and what somebody bought with an address that they
 * have signed in with. An open sale of a guest isn't bought yet, and somebody may be paying for it in
 * another browser. What an account opens and what moves with it both come from here.
 */
const theirs = Effect.fnUntraced(function* ({ account, proven }: Owner) {
  const { sql } = yield* Books;
  const asGuest = sql`account_id IS NULL AND lower(buyer_email) = ${proven?.toLowerCase() ?? null}`;
  return {
    payments: sql`(account_id = ${account} OR (${asGuest}
      AND (state <> 'open' OR renewal = 1 OR for_id IS NOT NULL OR bill IS NOT NULL)))`,
    subscriptions: sql`(account_id = ${account} OR (${asGuest}))`,
  };
});

interface Readdressed extends Owner {
  readonly before: string | null;
  readonly now: string | null;
}
/**
 * What comes about a payment or a subscription goes to the new address, also about an old one. The links
 * in earlier emails open nothing any more, because whoever reads the old mailbox could stop a
 * subscription with one, or learn the new address from the page of the bank.
 */
export const readdressBooks = Effect.fnUntraced(function* ({ before, now, ...owner }: Readdressed) {
  const { sql, payments, subscriptions } = yield* Books;
  const { account } = owner;
  const mine = yield* theirs(owner);
  const hasOld = sql`lower(buyer_email) IS ${before?.toLowerCase() ?? null}`;
  const ofAccount = sql`account_id = ${account}`;
  const taken = { accountId: account, guest: null };
  yield* payments.updateAll(sql`${mine.payments} AND ${hasOld} AND account_id IS NULL`, taken);
  yield* subscriptions.updateAll(
    sql`${mine.subscriptions} AND ${hasOld} AND account_id IS NULL`,
    taken,
  );
  yield* payments.updateAll(sql`${ofAccount} AND ${hasOld}`, { buyerEmail: now });
  yield* subscriptions.updateAll(sql`${ofAccount} AND ${hasOld}`, { buyerEmail: now });
  yield* sql`UPDATE payments_attempts SET payer = json_set(payer, '$.email', ${now})
    WHERE payer ->> 'accountId' = ${account}
      AND lower(payer ->> 'email') IS ${before?.toLowerCase() ?? null}`;
  yield* keepBooksOf(account);
  yield* subscriptions.renewLinks(ofAccount);
  // Nobody can do anything with the link of one that is paid or closed.
  yield* payments.renewLinks(sql`${ofAccount} AND state = 'open'`);
});

/**
 * Their subscriptions are over, and nobody can pay what is open. The books stay as they are. What they
 * paid as a guest stays theirs too, or else whoever comes next with the same address would have it. The
 * job does the rest, as for a record that goes.
 */
export const closeBooks = Effect.fnUntraced(function* ({
  account,
  addresses,
}: {
  readonly account: string;
  readonly addresses: readonly string[];
}) {
  const { sql, payments, subscriptions, attempts } = yield* Books;
  const asGuest = sql`account_id IS NULL
    AND lower(buyer_email) IN (SELECT lower(value) FROM json_each(${JSON.stringify(addresses)}))`;
  yield* payments.updateAll(asGuest, { accountId: account, guest: null });
  yield* subscriptions.updateAll(asGuest, { accountId: account, guest: null });
  yield* keepBooksOf(account);
  const now = yield* Clock.currentTimeMillis;
  const running = sql`account_id = ${account} AND state IN ('active', 'waiting')`;
  const next = sql`SELECT next_payment FROM payments_subscriptions WHERE ${running}`;
  const open = yield* payments.find(sql`account_id = ${account} AND state = 'open'`);
  yield* payments.closeAll(sql`account_id = ${account} AND state = 'open'`, "account_deleted");
  yield* payments.closeAll(
    sql`state IN ('waiting', 'processing') AND id IN (${next})`,
    "not_needed",
  );
  yield* attempts.updateAll(sql`look_at > ${now} AND payment_id IN (${next})`, { lookAt: now });
  // Nobody would have what they pay for on a page that is still open.
  yield* attempts.updateAll(
    sql`state IN ('asked', 'open') AND (payer ->> 'accountId' = ${account}
      OR payment_id IN (SELECT id FROM payments WHERE account_id = ${account}))`,
    {
      expiresAt: now,
      lookAt: now,
    },
  );
  yield* subscriptions.endAll(running, "removed", now);
  for (const order of new Set(open.map(({ goods }) => goods))) yield* tellOrder(order);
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
export const whatTheyPaid = Effect.fnUntraced(function* (owner: Owner) {
  const { sql } = yield* Books;
  const mine = yield* theirs(owner);
  const found = yield* sql`SELECT 1 WHERE EXISTS (SELECT 1 FROM payments WHERE ${mine.payments})
    OR EXISTS (SELECT 1 FROM payments_subscriptions WHERE ${mine.subscriptions})`;
  return found.length
    ? [{ needs: "payments.read" as const, label: forStaff.said("opens.payments") }]
    : [];
});

export const claimBooks = Effect.fnUntraced(function* ({
  account,
  person,
  email,
}: {
  readonly account: string;
  readonly person: string | null;
  readonly email: string;
}) {
  const { sql, payments, subscriptions } = yield* Books;
  const mine = sql`account_id = ${person} OR (account_id IS NULL AND lower(buyer_email) = ${email})`;
  const moved = { accountId: account, guest: null };
  yield* payments.updateAll(mine, moved);
  yield* subscriptions.updateAll(mine, moved);
  if (person)
    yield* sql`UPDATE payments_attempts SET payer = json_set(payer, '$.accountId', ${account})
    WHERE payer ->> 'accountId' = ${person}`;
  yield* keepBooksOf(account);
});
