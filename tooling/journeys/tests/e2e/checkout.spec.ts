import { expect } from "@playwright/test";

import { acceptInvitation, launchDemo, test } from "../installed-site.ts";
import { signInVisitor } from "../visitor.ts";

const listener = "listener@example.com";

test("after closing checkout, a listener can play the paid stops and keep a journal on another phone", async ({
  createSite,
  page,
  browser,
}) => {
  await using run = await launchDemo(await createSite("recordings", "weekend-walks"));
  const sample = await page.request.get(new URL("/api/audio/en/harbour-loop/1", run.site).href, {
    headers: { Range: "bytes=12-59" },
  });
  expect(sample.status()).toBe(206);
  expect(await sample.body()).toHaveLength(48);
  const recording = new URL("/api/audio/fr/harbour-loop/2", run.site).href;
  expect((await page.request.get(recording)).status()).toBe(403);
  expect(
    (await page.request.get(new URL("/src/recordings/harbour-loop-2.mp3", run.site).href)).status(),
  ).toBe(404);

  await page.goto(new URL("/en/audio/harbour-loop", run.site).href);
  await page.getByRole("button", { name: "Add to basket for £8" }).click();
  await page.getByRole("button", { name: "Review order" }).click();
  await signInVisitor(page, run.staff, listener);
  await page.getByRole("button", { name: "Pay £8" }).click();
  await expect(page.getByRole("button", { name: "Simulate payment" })).toBeVisible();
  const payment = await page.request
    .post(page.url(), {
      headers: { Origin: new URL(page.url()).origin },
      form: { decision: "pay" },
      maxRedirects: 0,
    })
    .catch(() => {
      throw new Error("Could not submit the test payment.");
    });
  expect(payment.status()).toBe(303);
  await page.close();
  await expect
    .poll(
      async () =>
        (await run.staff.post("api/data/list", { data: { collection: "journals" } })).json(),
      { timeout: 15_000 },
    )
    .toMatchObject({ items: [{ walk: "harbour-loop", visitedStops: [] }] });

  await using phone = await browser.newPage({
    baseURL: run.site,
    viewport: { width: 390, height: 844 },
  });
  await phone.goto("/en/account");
  await signInVisitor(phone, run.staff, listener);
  await expect(phone.getByRole("button", { name: "Sign out" })).toBeVisible();
  await phone.goto("/fr/audio/harbour-loop");
  await phone.getByRole("button", { name: "Écouter Ancien débarcadère" }).click();
  await expect
    .poll(() => phone.evaluate(() => document.querySelector("audio")?.currentTime))
    .toBeGreaterThan(0);
  const ferry = phone.getByRole("checkbox", { name: /Escalier du bac/u });
  const market = phone.getByRole("checkbox", { name: /Marché aux poissons/u });
  await ferry.check();
  await market.check();
  await expect(phone.getByText("2 étapes visitées sur 3")).toBeVisible();
  await phone.reload();
  await expect(ferry).toBeChecked();
  await expect(market).toBeChecked();
});

test("an installed shop applies its volume discount before the buyer accepts the price", async ({
  createSite,
  page,
}) => {
  await using run = await launchDemo(await createSite("postcards", "weekend-walks"));
  await page.goto(new URL("/en/shop", run.site).href);
  const pack = page.getByRole("button", { name: "Add Postcards from the quay to basket" });
  await pack.click();
  await pack.click();
  await pack.click();
  await page.getByRole("link", { name: "Basket (3)" }).click();
  await page.getByRole("radio", { name: /Ferry steps/u }).check();
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByText("Three or more packs")).toBeVisible();
  await expect(page.getByRole("button", { name: "Pay £15.30" })).toBeVisible();
});

test("a guest who leaves the payment page can cancel it and change the basket", async ({
  createSite,
  page,
}) => {
  await using run = await launchDemo(await createSite("change-of-mind", "weekend-walks"));
  await page.goto(new URL("/en/shop", run.site).href);
  await page.getByRole("button", { name: "Add Postcards from the quay to basket" }).click();
  await page.getByRole("link", { name: "Basket (1)" }).click();
  await page.getByRole("radio", { name: /Ferry steps/u }).check();
  await page.getByRole("button", { name: "Review order" }).click();
  await page.getByRole("button", { name: "Pay £6" }).click();
  await expect(page.getByRole("button", { name: "Simulate payment" })).toBeVisible();
  const payment = page.url();

  await page.goto(new URL("/en/basket", run.site).href);
  await expect(page.getByText("You have a payment open for this basket")).toBeVisible();
  await page.getByRole("button", { name: "Cancel payment and change basket" }).click();
  await page.getByRole("button", { name: "One more Postcards from the quay" }).click();
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByRole("button", { name: "Pay £12" })).toBeVisible();
  await page.goto(payment);
  await expect(page.getByText("Payment cancelled")).toBeVisible();
});

test("a guest keeps gift credit at sign-in and a staff refund reaches the linked receipt and player", async ({
  createSite,
  page,
  browser,
}) => {
  await using run = await launchDemo(await createSite("mixed-basket", "weekend-walks"));
  await page.goto(new URL("/en/shop", run.site).href);
  await page.getByRole("button", { name: "Add Harbour Loop audio walk to basket" }).click();
  await page.getByRole("button", { name: "Add Harbour Loop map, Folded paper to basket" }).click();
  await page.getByRole("link", { name: "Basket (2)" }).click();
  await page.getByRole("radio", { name: /Ferry steps/u }).check();
  await page.getByText("Discounts and gift cards").click();
  await page.getByLabel("Discount code").fill("HARBOUR10");
  await page.getByLabel("Gift card code").fill("WALK-DEMO-GIFT-500");
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByText("Who is the recording for?")).toBeVisible();
  await page.goto(new URL("/en/account", run.site).href);
  await signInVisitor(page, run.staff, listener);
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.goto(new URL("/en/basket", run.site).href);
  await expect(page.getByText("Gift card added")).toBeVisible();
  await page.getByRole("button", { name: "Review order" }).click();
  await expect(page.getByText("Includes £1.20 VAT")).toBeVisible();
  await page.getByRole("button", { name: "Pay £5.80" }).click();
  await page.getByRole("button", { name: "Simulate payment" }).click();
  await expect(page.getByRole("heading", { name: "What you ordered" })).toBeVisible();
  const recording = new URL("/api/audio/en/harbour-loop/2", run.site).href;
  expect((await page.request.get(recording)).status()).toBe(200);

  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Orders", exact: true }).click();
  await owner.getByRole("link", { name: /Harbour Loop map.*£10\.80/u }).click();
  const actions = owner.getByRole("button", { name: "More actions" });
  await actions.click();
  await owner.getByRole("menuitem", { name: "Create order link" }).click();
  await owner.getByRole("button", { name: "Create link" }).click();
  const link = await owner.getByLabel("Private order link").inputValue();
  await owner.getByRole("button", { name: "Done" }).click();
  await using recipient = await browser.newPage();
  await recipient.goto(link).catch(() => {
    throw new Error("Could not open the private order link.");
  });
  await expect(recipient.getByRole("heading", { name: "What you ordered" })).toBeVisible();
  expect(new URL(recipient.url()).hash).toBe("");
  expect((await recipient.request.get(recording)).status()).toBe(403);

  await actions.click();
  await owner.getByRole("menuitem", { name: "Refund" }).click();
  await owner.getByRole("button", { name: "Refund £5.80" }).click();
  await expect(owner.getByRole("heading", { name: "Refund history" })).toBeVisible();
  await expect.poll(async () => (await page.request.get(recording)).status()).toBe(403);
  await recipient.reload();
  await expect(recipient.getByText("This order was cancelled")).toBeVisible();
  await expect(recipient.getByText("We've refunded £5.80.")).toBeVisible();
});

test("retrying a return after a lost reply and a refresh records the goods once", async ({
  createSite,
  page,
  browser,
}) => {
  await using run = await launchDemo(await createSite("returns", "weekend-walks"));
  await page.goto(new URL("/en/shop", run.site).href);
  const pack = page.getByRole("button", { name: "Add Postcards from the quay to basket" });
  await pack.click();
  await pack.click();
  await page.getByRole("link", { name: "Basket (2)" }).click();
  await page.getByRole("radio", { name: /Ferry steps/u }).check();
  await page.getByRole("button", { name: "Review order" }).click();
  await page.getByRole("button", { name: /^Pay £/u }).click();
  await page.getByRole("button", { name: "Simulate payment" }).click();
  await expect(page.getByRole("heading", { name: "What you ordered" })).toBeVisible();

  await using owner = await browser.newPage();
  await acceptInvitation(owner, run.inviteFile);
  await owner.getByRole("link", { name: "Orders", exact: true }).click();
  await owner.getByRole("link", { name: /Postcards from the quay/u }).click();
  await owner.getByRole("button", { name: "Mark as packed" }).click();
  await owner.getByRole("checkbox", { name: /Postcards from the quay/u }).check();
  await owner.getByRole("dialog").getByRole("button", { name: "Mark as packed" }).click();
  await owner.getByRole("button", { name: "Mark as collected" }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Mark as collected" }).click();

  await owner.getByRole("button", { name: "Record a return" }).click();
  const dialog = owner.getByRole("dialog", { name: "Record a return" });
  await dialog.getByRole("button", { name: /^One more/u }).click();
  await owner.route(
    (url) => url.pathname.endsWith("/orders/update"),
    async (route) => {
      await route.fetch();
      await route.abort();
    },
    { times: 1 },
  );
  const submit = dialog.getByRole("button", { name: "Record a return" });
  await submit.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  const refreshed = owner.waitForResponse((response) => response.url().includes("/orders/"));
  await owner.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await refreshed;
  await submit.click();
  await expect(dialog).toBeHidden();
  const another = owner.getByRole("button", { name: "Record a return" });
  await expect(another).toBeVisible();
  await another.click();
  await expect(dialog.getByText("1 can come back")).toBeVisible();
});
