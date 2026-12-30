import type { Said } from "@repo/definition/texts";

import { Cause, type Decision, type UnusableReason } from "./books/rows.ts";
import { Alert, Note } from "./books/story.ts";
import { readableAccount } from "./provider-tools/account.ts";
import type { Amount, Reason } from "./provider/index.ts";
import { takenByHand } from "./rules/by-hand.ts";
import { samePeriod } from "./rules/periods.ts";
import { forStaff } from "./texts/staff/index.ts";

/** Everything that staff read about what happened. The books keep only what it was and its values. */

const { said } = forStaff;

/** Joins sentences, and leaves out those that there is nothing to say for. */
const together = (...parts: readonly (Said | null)[]): Said =>
  parts.filter((part) => part !== null);

/** The words of a bank or a provider stay as they are. */
const inBrackets = (words: string | null) => (words === null ? null : `(${words})`);

/** After "the money arrived, but". */
export const unusable = (because: UnusableReason) => said(`unusable.${because}`);
const arrivedBut = (because: UnusableReason) => said("arrivedBut", { why: unusable(because) });

const reasonFor = ({ because, said: words }: Reason) =>
  together(said(`reason.${because}`), inBrackets(words));

const decision = (amount: Amount, decided: typeof Decision.Type) =>
  said(`decided.${decided}`, { amount });

/** Why money went back. */
export const sayCause = Cause.match({
  site: (): Said => said("cause.site"),
  staff: ({ name }) => said("cause.staff", { name }),
  unusable: ({ because }) => arrivedBut(because),
  dispute: ({ amount, decided }) =>
    together(said("cause.dispute", { amount }), decided && decision(amount, decided)),
  dashboard: ({ amount, provider }) => said("cause.dashboard", { amount, provider }),
  forgotten: ({ amount, provider }) => said("cause.forgotten", { amount, provider }),
  mistake: ({ name, reason }) => said("cause.mistake", { name, reason }),
});

export const sayNote = Note.match({
  started: ({ title }): Said => said("note.started", { title }),
  asked: ({ staff, title }) => said("note.asked", { staff, title }),
  asked_again: ({ staff }) => said("note.asked_again", { staff }),
  on_its_way: () => said("note.on_its_way"),
  arrived: () => said("note.arrived"),
  at_the_door: () => said("note.at_the_door"),
  recorded: ({ staff, way }) => said(`note.recorded_${way}`, { staff }),
  not_there: ({ staff, provider }) => said("note.not_there", { staff, provider }),
  warned: () => said("note.warned"),
  invoice_corrected: ({ staff, reason, number }) =>
    said("note.invoice_corrected", { name: staff, reason, number }),
  nothing_to_pay: () => said("note.nothing_to_pay"),
  unusable: ({ because }) => together(arrivedBut(because), said("note.allGoesBack")),
  not_paid: ({ reason }) => reasonFor(reason),
  cancelled_unpaid: () => said("note.cancelled_unpaid"),
  found: ({ provider }) => said("note.found", { provider }),

  going_back: ({ amount, cause }) => together(said("note.going_back", { amount }), sayCause(cause)),
  went_back: ({ amount }) => said("note.went_back", { amount }),
  given_by_hand: ({ staff }) => said("note.given_by_hand", { staff }),
  owed: () => said("note.owed"),
  was_a_mistake: ({ staff, reason }) => said("cause.mistake", { name: staff, reason }),
  taken_back: ({ cause }) => sayCause(cause),
  counted: ({ amount }) => said("note.counted", { amount }),
  owed_again: ({ amount }) => said("note.owed_again", { amount }),
  checked_transfer: ({ staff, taken, same }) =>
    said(same ? "note.same_transfer" : "note.separate_transfer", { staff, taken }),
  was_marked: ({ staff, amount, provider }) => said("note.was_marked", { staff, amount, provider }),
  left_as_it_is: ({ staff }) => said("note.left_as_it_is", { staff }),
  dispute_decided: ({ amount, decided }) => decision(amount, decided),
  cancelled: ({ cause }) => together(said("note.cancelled"), sayCause(cause)),

  starts_later: () => said("note.starts_later"),
  took_over: () => said("note.took_over"),
  charged: ({ card }) => said("note.charged", { card }),
  link_sent: () => said("note.link_sent"),
  card_changed: ({ card }) => said("note.card_changed", { card }),
  card_forgotten: () => said("note.card_forgotten"),
  link_asked: () => said("note.link_asked"),
  needs_buyer: () => said("note.needs_buyer"),
  paused: () => said("note.paused"),
  stopped: ({ by }) => said(`note.stopped_by_${by}`),
  stopped_by_staff: ({ staff, now }) =>
    said(now ? "note.ended_by_staff" : "note.stopped_by_staff", { staff }),
  taking_a_break: ({ staff, until, timeZone }) =>
    said("note.taking_a_break", { staff, day: { day: until, timeZone } }),
  goes_on: ({ staff }) =>
    staff === null ? said("note.goes_on") : said("note.goes_on_by_staff", { staff }),
  kept: () => said("note.kept"),
  over: ({ because }) => said(`ended.${because}`),
});

/** A sale that the books lost when the data went back, as its invoice tells it. */
export interface LostSale {
  readonly number: string;
  readonly title: string;
  readonly buyer: string;
}

/** What only a person can decide or do, and what that is. */
export const sayAlert = (alert: Alert | null, timeZone: string, sale?: LostSale): Said => {
  if (!alert) return said("alert.unreadable");
  return Alert.match(alert, {
    taken_back: ({ cause, pauses, beyond }): Said =>
      together(
        sayCause(cause),
        beyond ? said("alert.beyond") : null,
        cause._tag === "dispute" && cause.decided === null ? said("alert.canObject") : null,
        said("alert.decide"),
        pauses ? said("alert.pauses") : null,
      ),
    refund_match: ({ amount, provider, taken, since }) =>
      said("alert.refund_match", { amount, provider, taken, moment: { moment: since, timeZone } }),
    which_refund: ({ amount, provider, marked, owed, held, taken }) =>
      held
        ? said("alert.whichHeld", {
            amount,
            provider,
            taken,
            earlier: { moment: marked.since, timeZone },
            newer: { moment: owed.since, timeZone },
          })
        : together(
            said("alert.which_refund", { amount, provider }),
            said("alert.markedOne", { moment: { moment: marked.since, timeZone } }),
            sayCause(marked.cause),
            said("alert.owedOne", { moment: { moment: owed.since, timeZone } }),
            sayCause(owed.cause),
            said("alert.whichOne", { provider }),
          ),
    won_back: ({ amount }) => said("alert.won_back", { amount }),
    unknown_money: ({ amount, back, isDisputed, currencyMismatchAt, provider, email, reference }) =>
      together(
        sale
          ? said("alert.lost_sale", { ...sale, amount, provider })
          : said("alert.unknown_money", { who: email ?? said("somebody"), amount, provider }),
        back ? said("alert.backAlready", { amount: back }) : null,
        isDisputed ? said("alert.disputed") : null,
        currencyMismatchAt !== undefined
          ? said("alert.currencyMismatch", { reference, provider })
          : said(back ? "alert.settleRest" : "alert.settleUnknown", { reference, provider }),
      ),
    refund_failed: ({ amount, reason, retry }) =>
      together(
        said("alert.refund_failed", { amount }),
        reasonFor(reason),
        said(`alert.retry.${retry}`),
      ),
    refund_restored: ({ amount }) => said("alert.refund_restored", { amount }),
    refund_disconnected: ({ amount, provider }) =>
      said("alert.refund_disconnected", { amount, provider }),
    refund_unclear: ({ amount, said: words }) =>
      together(said("alert.refund_unclear", { amount }), inBrackets(words)),
    refund_short: ({ amount, gave, asked, provider }) =>
      said("alert.refund_short", { missing: amount, gave, asked, provider }),
    refund_over: ({ gave, asked, provider }) =>
      said("alert.refund_over", { gave, asked, provider }),
    refund_slow: ({ amount, provider, since }) =>
      said("alert.refund_slow", { amount, provider, day: { day: since, timeZone } }),
    refund_by_hand: ({ amount, provider, account }) => {
      if (provider === takenByHand) return said("alert.takenByHand", { amount });
      const known = account && readableAccount(account);
      return together(
        account === null
          ? said("alert.cantSend", { provider })
          : said("alert.olderAccount", { provider: known ? `${provider}, ${known}` : provider }),
        said("alert.byHand", { amount }),
      );
    },
    schedule_mismatch: ({ provider, expected, collected, reference, accessUntil, billing }) =>
      together(
        said("alert.schedule_mismatch", {
          provider,
          reference,
          asked: expected.amount,
          has: collected.amount,
        }),
        samePeriod(expected, collected)
          ? null
          : said("alert.wrong_period", {
              from: { moment: expected.from, timeZone },
              until: { moment: expected.until, timeZone },
              starts: { moment: collected.from, timeZone },
              ends: { moment: collected.until, timeZone },
            }),
        accessUntil === null
          ? null
          : said("alert.accessUntil", { moment: { moment: accessUntil, timeZone } }),
        said(`alert.billing.${billing}`, { provider }),
      ),
    schedule_unclear: ({ said: words }) =>
      together(said("alert.schedule_unclear"), inBrackets(words)),
    schedule_refused: ({ said: words }) =>
      together(said("alert.schedule_refused"), inBrackets(words)),
    payment_unclear: ({ said: words }) =>
      together(said("alert.payment_unclear"), inBrackets(words)),
    uncounted: ({ amount }) => said("alert.uncounted", { amount }),
    wrong_amount: ({ provider, has, asked, reference, paidAt }) =>
      said("alert.wrong_amount", {
        provider,
        has,
        asked,
        reference,
        moment: { moment: paidAt, timeZone },
      }),
    other_account: ({ account, current }) => {
      const [before, now] = [readableAccount(account), readableAccount(current)];
      return together(
        before !== null && now !== null
          ? said("alert.other_account", { before, now })
          : said("alert.keysChanged"),
        said("alert.setOldKeys"),
      );
    },
    page_refused: ({ provider, said: words }) =>
      together(said("alert.page_refused", { provider }), inBrackets(words)),
    keys_refused: ({ provider, said: words }) =>
      together(said("alert.keys_refused", { provider }), inBrackets(words)),
    buyer_unknown: ({ provider, reference, plan, email }) =>
      together(
        email === null
          ? said("alert.buyer_unknown", { provider, reference })
          : said("alert.account_unknown", { email, provider, reference }),
        plan ? said("alert.plan_of_nobody") : null,
      ),
    not_compared: ({ provider }) => said("alert.not_compared", { provider }),
    payouts_unread: ({ provider, since }) =>
      said("alert.payouts_unread", { provider, day: { day: since, timeZone } }),
    payout_failed: ({ payout, reference, provider, amount, since, said: words, seenBy }) =>
      together(
        said(payout === null ? "alert.payout_never" : "alert.payout_failed", {
          amount,
          provider,
          reference,
          day: { day: since, timeZone },
        }),
        inBrackets(words),
        seenBy === null ? null : said("alert.payout_seen", { staff: seenBy }),
        said("alert.payout_retry", { provider }),
      ),
    payout_missing: ({ reference, provider, amount, since, staff }) =>
      said("alert.payout_missing", {
        staff,
        amount,
        provider,
        reference,
        day: { day: since, timeZone },
      }),
    compare_own_money: ({ since }) =>
      said("alert.compare_own_money", { day: { day: since, timeZone } }),
    compare_by_hand: ({ provider, since }) =>
      said("alert.compare_by_hand", { provider, day: { day: since, timeZone } }),
  });
};
