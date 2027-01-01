import { Refusal } from "@repo/module/runtime";
import { assert, expect, it } from "vitest";

import type { Alerts } from "../../src/contract/staff.ts";
import { browserOf, notify } from "../people.ts";
import { day, money, openSite } from "../site.ts";

/** The same numbers for a seed each time. */
const numbersFrom = (seed: number) => {
  let state = seed;
  return () => {
    state = Math.imul(state ^ (state >>> 15), 0x2c_1b_3c_6d) + 0x6d_2b_79_f5;
    return ((state ^ (state >>> 14)) >>> 0) / 2 ** 32;
  };
};

/**
 * Buyers, banks and staff do things in any order. Whatever that was, Pakshi's books and those of the
 * bank agree at the end, no buyer got more than was decided, and nobody is owed money without an
 * alert.
 */
it.each([26, 76, 80, 94, 95, 120, 135])(
  "keeps the same books as the bank, walk %i",
  async (seed) => {
    const site = await openSite();
    const next = numbersFrom(seed);
    const pick = <Item>(all: readonly Item[]) => all[Math.floor(next() * all.length)];
    const partOf = (minorUnits: number) => Math.max(1, Math.floor(minorUnits * next()));
    const guest = browserOf(site, null, "guest-1");
    const booking = { creates: { bookings: [{ day: "2027-04-01" }] }, amount: 10_000 };
    const bought = [
      await guest.buy({ title: "A trip", amount: 30_000, email: "a@home.example" }),
      await guest.buy({ ...booking, title: "A class", email: "a@home.example" }),
    ];
    let restore: (() => Promise<void>) | null = null;
    let answers = true;
    /** What somebody has decided to give back, also in the dashboard. */
    let due = 0;
    const transfers: { refund: string; reference: string; minorUnits: number }[] = [];
    const sum = (all: readonly { readonly minorUnits: number }[]) =>
      all.reduce((total, { minorUnits }) => total + minorUnits, 0);

    /** Refunds that a person has given back. They don't do it twice. */
    const given = new Set<string>();
    const dashboard = new Map<string, string>();
    const matchTransfer = async ({ about, refundMatch, asksWhichRefund }: Alerts[number]) => {
      expect(asksWhichRefund).toBe(false);
      if (!refundMatch) return;
      const same = dashboard.get(refundMatch.taken) === refundMatch.requested;
      await site.staff("money.refund_was_marked", { about, match: same ? "same" : "separate" });
    };
    /** They give it back in the dashboard or by bank transfer, or let Pakshi try again. */
    const settleRefund = async (refund: string, payment: string | null) => {
      assert.isNotNull(payment);
      if (given.has(refund)) return null;
      const way = answers
        ? pick(["again", "dashboard", "mark", "transfer", "transfer", "markFirst", "markFirst"])
        : "again";
      try {
        await site.staff("money.prepare_refund", { payment, left: null });
      } catch (error) {
        if (!(error instanceof Refusal && error.code === "condition")) throw error;
      }
      const detail = await site.staff("money.payment", { id: payment });
      const owed = detail.refunds.find(({ id }) => id === refund);
      // Preparing the refund can find the same transfer in the provider's dashboard.
      if (!owed || owed.state === "done") {
        assert.notInclude(
          detail.alerts.map((alert) => alert.refund),
          refund,
        );
        return null;
      }
      const { reference } = detail;
      assert.isNotNull(reference);
      const [minorUnits] = owed.amount.$money;
      if (way === "again") return site.staff("money.refund_again", { refund });
      if (way === "transfer" || way === "markFirst") {
        await site.staff("money.refund_is_done", { refund });
        given.add(refund);
        if (way === "markFirst" && (await site.bank.takeBack(reference, "refund", minorUnits))) {
          const sent = (await site.bank.refunds()).at(-1);
          assert.isDefined(sent);
          dashboard.set(sent.id, refund);
        } else transfers.push({ refund, reference, minorUnits });
        return null;
      }
      if (!(await site.bank.takeBack(reference, "refund", minorUnits))) return null;
      given.add(refund);
      const sent = (await site.bank.refunds()).at(-1);
      assert.isDefined(sent);
      dashboard.set(sent.id, refund);
      // Not everybody marks it.
      return way === "dashboard" ? null : site.staff("money.refund_is_done", { refund });
    };
    const things = {
      refund: async () => {
        const minorUnits = pick([1000, 1000, 1000, 1000, partOf(8000)]) ?? 1000;
        const amount = money(minorUnits);
        const wanted = { payment: pick(bought) ?? "", record: null, amount };
        const keep = next() < 0.7;
        const once = `${next()}`;
        // It can be more than is left.
        try {
          await site.call("payments.refund", { ...wanted, keep, once });
          due += minorUnits;
        } catch (error) {
          if (!(
            error instanceof Refusal &&
            (error.code === "invalid" || error.code === "condition")
          ))
            throw error;
        }
      },
      takenBack: async () => {
        const paid = pick(await site.bank.payments());
        const why = pick(["refund", "dispute"] as const) ?? "refund";
        const minorUnits = partOf((paid?.minorUnits ?? 0) / 2);
        const isTaken = paid && (await site.bank.takeBack(paid.reference, why, minorUnits));
        if (isTaken && why === "refund") due += minorUnits;
      },
      decision: async () => {
        const open = (await site.bank.refunds()).filter(
          ({ why, decided }) => why === "dispute" && decided === null,
        );
        const dispute = pick(open);
        if (dispute) await site.bank.decide(dispute.id, next() < 0.6 ? "won" : "lost");
      },
      staff: async () => {
        const alert = pick(await site.staff("money.alerts", {}));
        if (alert?.refund) {
          if (alert.canTryAgain) await settleRefund(alert.refund, alert.payment);
          else if (given.has(alert.refund))
            await site.staff("money.refund_is_done", { refund: alert.refund });
        } else if (alert?.refundMatch || alert?.asksWhichRefund) await matchTransfer(alert);
        else if (alert) await site.staff("money.solved", { about: alert.about });
      },
      returned: async () => {
        const ours = (await site.bank.refunds()).filter(({ ours: sent, fails }) => sent && !fails);
        const refund = pick(ours);
        if (!refund) return;
        await site.bank.returnRefund(refund.id);
        // A separate recovery case covers a returned refund without a notice.
        await notify(site, { id: refund.id });
      },
      mood: () => site.bank.feel({ refunds: pick(["done", "refused", "bounce"]) ?? "done" }),
      silence: () => {
        answers = next() < 0.6;
        return site.bank.feel({ answers });
      },
      backup: async () => {
        if (!restore) {
          restore = await site.backUp();
          return;
        }
        await site.advance(60_000);
        await restore();
        restore = null;
      },
    };
    const { refund, takenBack, decision, staff } = things;
    const often = [
      refund,
      refund,
      takenBack,
      decision,
      staff,
      staff,
      things.backup,
      ...Object.values(things),
    ];
    await site.bank.feel({ refunds: "refused" });
    for (let step = 0; step < 40; step += 1) {
      await (pick(often) ?? refund)();
      await (next() < 0.5 ? site.settleDown() : site.advance(Math.floor(day * next())));
    }

    await site.bank.feel({ refunds: "done", answers: true });
    for (let round = 0; round < 4; round += 1) {
      await site.advance(5 * day);
      for (const alert of await site.staff("money.alerts", {})) {
        if (alert.refundMatch || alert.asksWhichRefund) await matchTransfer(alert);
      }
      for (const { refund, canTryAgain } of await site.staff("money.alerts", {})) {
        if (!refund) continue;
        if (canTryAgain) await site.staff("money.refund_again", { refund });
        else if (given.has(refund)) await site.staff("money.refund_is_done", { refund });
      }
    }
    await site.advance(5 * day);
    const back = (await site.bank.refunds()).filter(
      ({ fails, decided }) => !fails && decided !== "won",
    );
    const disputed = sum(back.filter(({ why }) => why === "dispute"));
    expect(sum(back) + sum(transfers)).toBeLessThanOrEqual(due + disputed);

    const { items } = await site.call("payments.all", {
      from: null,
      until: null,
      accountId: null,
      cursor: null,
    });
    const paid = await site.bank.payments();
    expect(paid.map(({ minorUnits }) => minorUnits)).toEqual([30_000, 10_000]);
    expect(items).toHaveLength(2);
    for (const [index, id] of bought.entries()) {
      const receipt = paid[index];
      assert.isDefined(receipt);
      const payment = await site.staff("money.payment", { id });
      expect(payment.reference).toBe(receipt.reference);
      const online = back.filter(({ payment }) => payment === receipt.reference);
      const manual = transfers.filter(({ reference }) => reference === receipt.reference);
      const returned = sum(online) + sum(manual);
      expect(payment.retained).toEqual(money(receipt.minorUnits - returned));
      const done = payment.refunds.filter(({ state }) => state === "done");
      expect(done).toHaveLength(online.length + manual.length);
      for (const { id: reference, minorUnits } of online)
        expect(done).toContainEqual(
          expect.objectContaining({ reference, amount: money(minorUnits) }),
        );
      for (const { refund, minorUnits } of manual)
        expect(done).toContainEqual(
          expect.objectContaining({ id: refund, reference: null, amount: money(minorUnits) }),
        );

      const item = items.find((one) => one.id === id);
      assert.isDefined(item);
      const confirmed = item.refunds.reduce((total, { amount }) => total + amount.$money[0], 0);
      expect(confirmed).toBe(returned);
      const held = payment.refunds.filter(({ state }) => state !== "done" && state !== "won");
      for (const one of held)
        expect(payment.alerts).toContainEqual(
          expect.objectContaining({ refund: one.id, canTryAgain: false }),
        );
      const reserved = held.reduce((total, { amount }) => total + amount.$money[0], 0);
      expect(item.refunded?.$money[0] ?? 0).toBe(returned + reserved);
      expect(payment.left).toEqual(money(receipt.minorUnits - returned - reserved));
    }
  },
);
