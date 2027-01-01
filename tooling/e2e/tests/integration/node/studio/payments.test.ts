import { createHmac } from "node:crypto";

import { expect, type Page } from "@playwright/test";
import { it } from "vitest";

import {
  addClub,
  addPerson,
  openBrowser,
  openPage,
  openStudio,
  sell,
  settle,
  staff,
  startSale,
} from "./school";

const phone = { width: 390, height: 844 };
const nora = { name: "Nora Lind", email: "nora@example.com" };

/** The six digits that an authenticator app shows for a half-minute interval. */
function codeFor(key: string, step = Math.floor(Date.now() / 30_000)) {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = key
    .replaceAll(/\s/gu, "")
    .split("")
    .map((letter) => letters.indexOf(letter).toString(2).padStart(5, "0"))
    .join("");
  const bytes = (bits.match(/.{8}/gu) ?? []).map((byte) => Number.parseInt(byte, 2));
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(step));
  const hash = createHmac("sha1", Buffer.from(bytes)).update(time).digest();
  const number = hash.readUInt32BE((hash.at(-1) ?? 0) & 15) & 0x7f_ff_ff_ff;
  return String(number % 1_000_000).padStart(6, "0");
}

const refundOf = (page: Page) => page.getByRole("dialog", { name: /^Refund/u });
/** The window closes once the refund is saved. Before that, the clock finds nothing to do. */
async function giveBack(page: Page, button: string | RegExp) {
  await refundOf(page).getByRole("button", { name: button }).click();
  await expect(refundOf(page)).toBeHidden();
}

it("lets staff keep a bill when they press Back before asking for payment", async () => {
  const page = await openStudio();
  await openPage(page, "Payments");
  await page.getByRole("button", { name: "Ask for a payment" }).click();
  const title = page.getByLabel("What is it for?");
  await title.fill("Two singing lessons");
  await page.goBack();
  const question = page.getByRole("alertdialog", { name: "Leave without saving?" });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(title).toHaveValue("Two singing lessons");
  await page.goBack();
  await question.getByRole("button", { name: "Leave" }).click();
  await expect(title).toBeHidden();
});

it("finds a payment, gives a part back, and then the rest with the booking", async () => {
  const clubId = await addClub();
  const creates = { clubPlaces: [{ child: "Léa", clubId }] };
  await sell({ title: "Pottery club", amount: 4500, creates, buyer: nora });
  const page = await openStudio();
  await openPage(page, "Payments");
  await page.getByPlaceholder("Search by name").fill("45.00");
  await page.getByRole("link", { name: "Nora Lind" }).click();

  await page.getByRole("button", { name: "Refund…" }).click();
  await refundOf(page).getByLabel("How much?").fill("7.50");
  // Whoever gives back a part mostly lets them keep it.
  await expect(refundOf(page)).toContainText("£7.50 goes back to Nora Lind, and £37.50 stays");
  await expect(refundOf(page)).toContainText("They keep what they bought.");
  await giveBack(page, "Refund £7.50");
  await expect(page.getByText("£7.50 goes back. Developer asked for it in Studio.")).toBeVisible();

  const bookings = () =>
    staff.call("records.list", {
      collection: "clubPlaces",
      show: "all",
      search: null,
      where: {},
      orderBy: [],
      limit: 10,
      cursor: null,
    });
  expect((await bookings()).items).toMatchObject([{ values: { child: "Léa", clubId } }]);
  await page.getByRole("button", { name: "Refund…" }).click();
  await expect(refundOf(page)).toContainText("This is cancelled: “Léa” in Club places.");
  await giveBack(page, "Refund £37.50");
  await settle();
  await expect(page.getByText("Refunded", { exact: true })).toBeVisible();
  expect((await bookings()).items).toEqual([]);
});

it("gives the money back once if the connection breaks before the answer", async () => {
  const id = await sell({ title: "Drum lessons", amount: 4500, buyer: nora });
  const page = await openStudio();
  await openPage(page, "Payments");
  await page.goto(new URL(`/studio/payments/${id}`, page.url()).href);
  await page.getByRole("button", { name: "Refund…" }).click();
  await refundOf(page).getByLabel("How much?").fill("10.00");
  let isBreaking = true;
  await page.route("**/staff/call", async (route) => {
    const isRefund = route.request().postData()?.includes('"money.refund"');
    if (!isRefund || !isBreaking) return route.continue();
    isBreaking = false;
    await route.fetch();
    return route.abort("connectionreset");
  });
  await refundOf(page).getByRole("button", { name: "Refund £10.00" }).click();
  // Studio asks what became of it, and there is nothing left to press.
  await expect(refundOf(page)).toContainText("£10.00 goes back to Nora Lind.");
  await expect(refundOf(page).getByRole("button", { name: /^Refund/u })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByText(/^Paid, .*£10\.00/u)).toBeVisible();

  // A colleague gives something back meanwhile. What somebody typed stays, and the dialog says it.
  await page.getByRole("button", { name: "Refund…" }).click();
  await refundOf(page).getByLabel("How much?").fill("5.00");
  const once = crypto.randomUUID();
  const seenBy = { payment: id, once, left: null } as const;
  const { seen, left } = await staff.call("money.prepare_refund", seenBy);
  const amount = { $money: [1000, "GBP"] } as const;
  const theirs = { payment: id, amount, keep: true, left, seen, once };
  await staff.call("money.refund", theirs);
  await page.context().setOffline(true);
  await page.context().setOffline(false);
  await expect(refundOf(page)).toContainText("These are the amounts now.");
  await expect(refundOf(page)).toContainText("£5.00 goes back to Nora Lind, and £20.00 stays");
  await giveBack(page, "Refund £5.00");
  await expect(page.getByText(/^Paid, .*£25\.00/u)).toBeVisible();

  // The same request again gives nothing more, and nobody can begin from an old page.
  await staff.call("money.refund", theirs);
  const old = { payment: id, left: { $money: [4500, "GBP"] } } as const;
  await expect(staff.call("money.prepare_refund", old)).rejects.toThrow("£25.00 went back already");
  const payment = await staff.call("money.payment", { id });
  expect(payment.left).toEqual({ $money: [2000, "GBP"] });
  expect(payment.refunds).toHaveLength(3);
});

it("asks a colleague for an authenticator app first, and then goes on with the refund", async () => {
  const id = await sell({ title: "Donation", amount: 2000, buyer: nora });
  const invited = { email: "mira@millstreet.example", role: "manager" } as const;
  const { url } = await staff.call("staff.invite", invited);
  const page = await openBrowser();
  await page.goto(url);
  await page.getByLabel("Your name").fill("Mira");
  await page.getByLabel("Choose a password").fill("frogs in the pond");
  await page.getByRole("button", { name: "Get started" }).click();
  await openPage(page, "Payments");
  await page.getByRole("link", { name: "Nora Lind" }).first().click();
  await expect(page).toHaveURL(new RegExp(id, "u"));

  await page.getByRole("button", { name: "Refund…" }).click();
  await page.getByRole("button", { name: "Set it up" }).click();
  await page.getByLabel("Your password now").fill("frogs in the pond");
  await page.getByRole("button", { name: "Next" }).click();
  const key = await page.getByText(/^(?:[A-Z2-7]{4} ?)+[A-Z2-7]*$/u).innerText();
  await page.getByLabel("Code").fill(codeFor(key));
  await page.getByRole("button", { name: "Connect" }).click();
  await page.getByRole("button", { name: "I've kept them" }).click();
  await refundOf(page).getByRole("button", { name: "Refund £20.00" }).click();
  const question = page.getByRole("dialog", { name: "Verify with a new code" });
  // The verifier accepts either neighbouring interval. Submission can cross into the next one.
  const step = Math.floor(Date.now() / 30_000);
  const accepted = [-1, 0, 1, 2].map((offset) => Number(codeFor(key, step + offset)));
  let wrong = 0;
  while (accepted.includes(wrong)) wrong++;
  await question.getByLabel("Code").fill(String(wrong).padStart(6, "0"));
  await question.getByRole("button", { name: "Go on" }).click();
  await expect(question).toContainText("This code isn't right.");
  expect((await staff.call("money.payment", { id })).refunds).toEqual([]);
  await question.getByLabel("Code").fill(codeFor(key));
  await question.getByRole("button", { name: "Go on" }).click();
  await expect(refundOf(page)).toBeHidden();
  await expect(page.getByText("£20.00 goes back. Mira asked for it in Studio.")).toBeVisible();
  expect((await staff.call("money.payment", { id })).refunds).toHaveLength(1);
});

it("gives money back by hand and ticks it off, on a phone", async () => {
  const buyer = { name: "Anaïs Leclezio", email: "anais@example.com" };
  await sell({ title: "School trip", amount: 900_000, currency: "MUR", buyer });
  const page = await openStudio(phone);
  await openPage(page, "Payments");
  await page.getByRole("link", { name: "Anaïs Leclezio" }).click();
  await page.getByRole("button", { name: "Refund…" }).click();
  await expect(refundOf(page)).toContainText("Pakshi can't send this refund.");
  await expect(refundOf(page)).toContainText(
    "Check mIPS and your bank records before refunding manually.",
  );
  await giveBack(page, /^Refund/u);
  await settle();
  await page.goto(page.url().replace(/\/payments.*/u, "/"));
  await page.getByRole("link", { name: /School trip, Anaïs Leclezio/u }).click();
  await page.getByRole("button", { name: "I've refunded it" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "I've refunded it" }).click();
  await expect(page.getByText("Developer gave the money back by hand.")).toBeVisible();
  await expect(page.getByRole("button", { name: "I've refunded it" })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(phone.width);
});

const ada = { name: "Ada Okafor", email: "ada@example.com" };

async function openVisitBill() {
  const visit = crypto.randomUUID();
  await staff.call("records.create", {
    collection: "visits",
    id: visit,
    values: {
      family: "The Okafors",
      email: ada.email,
      children: 1,
      days: [{ id: crypto.randomUUID(), day: "2027-03-01" }],
    },
  });
  const { url } = await startSale({
    title: "Lunch",
    amount: 600,
    buyer: ada,
    for: { visits: visit },
    once: "lunch",
  });

  const page = await openStudio();
  await openPage(page, "School visits");
  await page.getByRole("link", { name: "The Okafors" }).click();
  return { page, url };
}

it("copies the link of a bill from the family's visit", async () => {
  const { page, url } = await openVisitBill();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy the link: Lunch" }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);
});

it("goes from a bill to the person and ends their membership", async () => {
  await addPerson(ada);
  const { items } = await staff.call("accounts.list", { search: "ada@", cursor: null });
  await sell({
    title: "Friend of the school",
    amount: 800,
    buyer: ada,
    every: "month",
    opens: { articles: "all" },
    account: items[0]?.id ?? "",
  });
  const { page } = await openVisitBill();
  await page.getByRole("link", { name: /Lunch/u }).click();
  await page.getByRole("link", { name: "Ada Okafor", exact: true }).click();
  await expect(page.getByText("Paid: £8.00")).toBeVisible();
  await expect(page.getByText(/^Renews/u)).toBeVisible();
  await page.getByRole("link", { name: "Friend of the school" }).first().click();
  await page.getByRole("button", { name: "End it…" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "End it" }).click();
  await expect(page.getByText("Developer stopped it in Studio, so it won't renew.")).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^Ends: /u)).toBeVisible();
});
