import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { type BrowserContextOptions, expect } from "@playwright/test";
import { createStaffClient } from "@repo/staff-client";
import { it, type TestContext } from "vitest";

import { browserSite, submitSlowly } from "./browser-site";

const shipped = join(dirname(fileURLToPath(import.meta.resolve("pakshi"))), "blocks");
const blocks = await Promise.all(
  [
    "parts.ts",
    "purchase.tsx",
    "cart.tsx",
    "cart-actions.ts",
    "consent.tsx",
    "sign-in.tsx",
    "sign-in-actions.ts",
    "account.tsx",
    "account-actions.ts",
    "checkout.tsx",
    "checkout-actions.ts",
    "order.tsx",
    "order-queries.ts",
  ].map(
    async (name) => [`src/blocks/${name}`, await readFile(join(shipped, name), "utf8")] as const,
  ),
);

const files = {
  ...Object.fromEntries(blocks),
  "src/site.ts": `
import { defineSite, field, records, single } from "pakshi";
import { shippo } from "pakshi/couriers";

export const site = defineSite({
  name: "Hill Lane Pottery",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@hill-lane.example" },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB", "US"], couriers: [shippo()] },
  pages: { signIn: "/welcome", account: "/you", checkout: "/checkout", order: "/order" },
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
    pots: records({ owned: true, whenAccountDeleted: "delete", fields: { glaze: field.text() } }),
  },
});
`,
  "src/pots.ts": `
import { action, field, go, query } from "pakshi";
import { site } from "./site";

export const myPots = query(async () =>
  (await site.data.pots.all()).map(({ glaze }) => glaze).join(),
);
export const firePot = action({
  signedIn: true,
  input: { glaze: field.text() },
  refusals: { sign_in: "Sign in, and your pot is fired." },
  run: async ({ input }) => { await site.data.pots.create(input); },
});
export const buy = action({
  input: { variant: field.text() },
  run: async ({ input }) => {
    await site.shop.cart.add(input.variant, 2);
    return go("/bag");
  },
});
`,
  "src/routes/visit.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { Consent } from "../blocks/consent";

export const Route = createFileRoute("/visit")({
  component: () => (
    <>
      <Consent for="media" name="Our studio tour on Film">
        <iframe title="Our studio" src="https://film.example/tour" />
      </Consent>
      <footer>
        <Consent for="statistics">
          <script async src="https://counts.example/script.js" />
        </Consent>
      </footer>
    </>
  ),
});
`,
  "src/routes/pots.tsx": `
import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { firePot, myPots } from "../pots";

export const Route = createFileRoute("/pots")({
  loader: () => myPots(),
  component: () => (
    <main>
      <strong>{Route.useLoaderData()}</strong>
      <ActionForm action={firePot}>
        {(form) => (
          <>
            <input {...form.field("glaze")} aria-label="Glaze" />
            <button>Fire it</button>
          </>
        )}
      </ActionForm>
      <Link to="/welcome">Come in</Link>
    </main>
  ),
});
`,
  "src/routes/buy.$variant.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";
import { buy } from "../pots";

export const Route = createFileRoute("/buy/$variant")({
  component: () => (
    <ActionForm action={buy} values={Route.useParams()}>
      {() => <button>Buy it</button>}
    </ActionForm>
  ),
});
`,
  "src/routes/bag.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { Cart } from "../blocks/cart";
import { openCart } from "../blocks/cart-actions";

export const Route = createFileRoute("/bag")({
  loader: () => openCart(),
  component: () => <Cart cart={Route.useLoaderData()} />,
});
`,
  "src/routes/checkout.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { Checkout } from "../blocks/checkout";
import { openCheckout } from "../blocks/checkout-actions";

export const Route = createFileRoute("/checkout")({
  loader: () => openCheckout(),
  component: () => <Checkout checkout={Route.useLoaderData()} />,
});
`,
  "src/routes/order.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { Order } from "../blocks/order";
import { openOrder } from "../blocks/order-queries";

export const Route = createFileRoute("/order")({
  validateSearch: (search) => ({ order: String(search.order ?? "") }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => openOrder(deps),
  component: () => <Order order={Route.useLoaderData()} />,
});
`,
  "src/routes/welcome.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { SignIn } from "../blocks/sign-in";
import { openSignIn } from "../blocks/sign-in-actions";

export const Route = createFileRoute("/welcome")({
  loader: () => openSignIn(),
  component: () => <SignIn signIn={Route.useLoaderData()} />,
});
`,
  "src/routes/you.tsx": `
import { createFileRoute } from "@tanstack/react-router";
import { Account } from "../blocks/account";
import { openAccount } from "../blocks/account-actions";

export const Route = createFileRoute("/you")({
  loader: () => openAccount(),
  component: () => <Account account={Route.useLoaderData()} />,
});
`,
};

const openSite = browserSite(files);

async function openPottery(context: TestContext, options: BrowserContextOptions = {}) {
  const { address, runtime, page, newPage } = await openSite(context, options);
  // Without JavaScript nothing waits for somebody who is quicker than any person.
  const readPage = () => page.waitForTimeout(options.javaScriptEnabled === false ? 2000 : 0);
  const askForCode = async (email: string) => {
    await readPage();
    await page.getByLabel("Email address").fill(email);
    await page.getByRole("button", { name: "Email me a code" }).click();
    await page.getByText(`We sent an email to ${email}.`).waitFor();
    await runtime.settle();
    return /^\d{4}\s\d{4}/u.exec((await runtime.emails()).at(-1)?.subject ?? "")?.[0] ?? "";
  };
  const type = async (code: string) => {
    await readPage();
    await page.getByLabel("Code", { exact: true }).fill(code);
    await page.getByRole("button", { name: "Sign in" }).click();
  };
  return { address, runtime, newPage, page, askForCode, type };
}

it("loads a film on its own and stops outside statistics when the visitor changes their mind", async (context) => {
  const { address, page } = await openPottery(context);
  const outside: string[] = [];
  await page.route("https://*.example/**", async (route) => {
    outside.push(route.request().url());
    await route.fulfill({ body: "", contentType: "text/javascript" });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const response = await page.goto(address + "/visit", { waitUntil: "networkidle" });
  expect(await response?.text()).not.toMatch(/(?:film|counts)\.example/u);
  await button("No").click();
  await page.reload({ waitUntil: "networkidle" });
  await expect(button("Yes")).toBeHidden();
  expect(outside).toEqual([]);

  await button("Load Our studio tour on Film").click();
  await expect.poll(() => outside).toEqual(["https://film.example/tour"]);
  await button("Cookie settings").click();
  await button("Yes").click();
  await expect.poll(() => outside).toContain("https://counts.example/script.js");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByTitle("Our studio")).toBeHidden();
  await expect(page.locator('script[src="https://counts.example/script.js"]')).toBeAttached();
  await button("Cookie settings").click();
  outside.length = 0;
  await Promise.all([page.waitForEvent("load"), button("No").click()]);
  await page.waitForLoadState("networkidle");
  await expect(button("Yes")).toBeHidden();
  expect(outside).toEqual([]);
}, 60_000);

it("signs somebody in on the site's own page, and does what they had begun", async (context) => {
  const { address, page, askForCode, type } = await openPottery(context);
  await page.goto(`${address}/pots`, { waitUntil: "networkidle" });
  await page.getByLabel("Glaze").fill("Celadon");
  await page.getByRole("button", { name: "Fire it" }).click();
  await expect(page.getByRole("status")).toContainText("Sign in, and your pot is fired.");
  expect(new URL(page.url()).pathname).toBe("/welcome");

  const code = await askForCode("ana@home.example");
  await expect(page.getByLabel("Code", { exact: true })).toBeFocused();
  await type("1");
  await expect(page.getByText("This code isn't right")).toBeVisible();
  // Now they look whether they mistyped the address.
  await expect(page.getByText("We sent an email to ana@home.example.")).toBeVisible();
  const again = page.getByRole("button", { name: "Send a new code" });
  await again.click();
  await expect(
    page.getByRole("status").filter({ hasText: "We sent another email." }),
  ).toBeVisible();
  await expect(again).toBeFocused();
  await page.reload();
  await expect(page.getByText("We sent an email to a…@home.example.")).toBeVisible();
  await type(code);
  await expect(page.locator("strong")).toHaveText("Celadon");
  expect(page.url()).toBe(`${address}/pots`);

  await page.goto(`${address}/you`, { waitUntil: "networkidle" });
  await page.getByLabel("Name").fill("Ana");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("We saved the details you sent.");
  await expect(page.getByLabel("Name")).toHaveValue("Ana");
  await expect(page.getByRole("button", { name: "Save" })).toBeFocused();
  await page.goto(`${address}/pots`, { waitUntil: "networkidle" });

  // Whoever is in already doesn't stay on the page for signing in.
  await page.getByRole("link", { name: "Come in" }).click();
  await page.waitForURL(`${address}/pots`);
}, 60_000);

it("keeps the name typed while the previous name was saving", async (context) => {
  const { address, page, askForCode, type } = await openPottery(context);
  await page.goto(`${address}/welcome?returnTo=/you`, { waitUntil: "networkidle" });
  await type(await askForCode("ana@home.example"));
  const name = page.getByLabel("Name");
  const save = page.getByRole("button", { name: "Save" });
  await name.fill("Ana");
  const reply = await submitSlowly(save);
  await name.fill("Ana Smith");
  await reply();

  await expect(page.getByRole("status")).toHaveText("We saved the details you sent.");
  await expect(name).toHaveValue("Ana Smith");
  await expect(name).toBeFocused();
  const next = await submitSlowly(save);
  await expect(page.getByRole("status")).toBeEmpty();
  await next();
  await expect(page.getByRole("status")).toHaveText("We saved the details you sent.");
  await page.reload();
  await expect(name).toHaveValue("Ana Smith");
}, 60_000);

it("signs in, keeps details and signs out without JavaScript", async (context) => {
  const { address, page, askForCode, type } = await openPottery(context, {
    javaScriptEnabled: false,
  });
  await page.goto(`${address}/pots`);
  await page.getByRole("link", { name: "Come in" }).click();
  await askForCode("bo@home.example");
  await page.getByRole("button", { name: "Use another address" }).click();
  const code = await askForCode("ana@home.example");
  await type("1");
  await expect(page.getByText("This code isn't right")).toBeVisible();
  await type(code);
  expect(page.url()).toBe(`${address}/pots`);

  await page.goto(`${address}/you`);
  await page.getByLabel("Name").fill("Ana");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("status")).toHaveText("We saved the details you sent.");
  await page.goto(`${address}/you`);
  await expect(page.getByLabel("Name")).toHaveValue("Ana");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.goto(`${address}/you`);
  expect(page.url()).toBe(`${address}/welcome?returnTo=%2Fyou`);
}, 60_000);

it("signs in with a passkey, from the field for the address and with the button", async (context) => {
  const {
    address: number,
    page,
    askForCode,
    type,
  } = await openPottery(context, {
    userAgent:
      "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36",
  });
  // A passkey belongs to a name, and a browser makes none for an address of numbers.
  const address = number.replace("127.0.0.1", "localhost");
  const authenticator = await page.context().newCDPSession(page);
  await authenticator.send("WebAuthn.enable");
  await authenticator.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const signOut = async () => {
    await page.goto(`${address}/you`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Sign out", exact: true }).click();
    await page.waitForURL(`${address}/`);
  };
  await page.goto(`${address}/welcome?returnTo=/you`, { waitUntil: "networkidle" });
  await type(await askForCode("ana@home.example"));
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByText("This phone or computer has a passkey now.")).toBeVisible();
  const passkeys = page.getByRole("listitem").filter({ hasText: "Chrome on Android, " });
  await expect(passkeys).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Add a passkey" })).toBeFocused();
  await page.getByRole("button", { name: "Add a passkey" }).click();
  await expect(page.getByRole("alert")).toHaveText(
    "This phone or computer has a passkey for your account already.",
  );

  // The one in this test takes the first passkey that the field offers.
  await signOut();
  await page.goto(`${address}/welcome?returnTo=/you`);
  await page.waitForURL(`${address}/you`);

  await signOut();
  await page.addInitScript(() => {
    PublicKeyCredential.isConditionalMediationAvailable = async () => false;
  });
  const usePasskey = async () => {
    await page.goto(`${address}/welcome?returnTo=/you`);
    await page.getByRole("button", { name: "Use a passkey" }).click();
  };
  await usePasskey();
  await page.waitForURL(`${address}/you`);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(passkeys).toHaveCount(0);
  // The button has gone with its row, and the next one is near.
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Add a passkey" })).toBeFocused();
  await signOut();
  await usePasskey();
  await expect(page.getByRole("alert")).toHaveText(
    "Signing in with a passkey didn't work. Try again, or use a code by email.",
  );
}, 60_000);

async function openShop(context: TestContext, units: number) {
  const pottery = await openPottery(context);
  const staff = createStaffClient({ send: pottery.runtime.askAsStaff });
  const variant = crypto.randomUUID();
  const [language, collection] = ["en-GB", "shop/products"];
  const values = { title: "Celadon bowl", variants: [{ id: variant, options: [] }] };
  const entry = { collection, id: crypto.randomUUID() };
  const { revision } = await staff.call("content.save_draft", {
    ...entry,
    language,
    values,
    seo: null,
    revision: null,
  });
  await staff.call("shop.set_prices", {
    changes: [{ product: entry.id, variant, price: { from: null, to: { $money: [1800, "GBP"] } } }],
  });
  await staff.call("content.publish", { ...entry, languages: [language], revision });
  await staff.call("stock.count", {
    once: "first",
    changes: [{ product: entry.id, variant, revision: 0, from: 0, to: units }],
  });
  return { ...pottery, staff, variant, language };
}

it("accepts a larger deposit on the quantity left in the bag and pays the balance", async (context) => {
  const { address, page, staff, variant, language } = await openShop(context, 2);
  await staff.call("ways_to_pay.save_deposit", { from: null, rate: 1250 });
  await staff.call("shop.save_delivery", {
    id: "pickup",
    revision: 0,
    name: { [language]: "Pick up" },
    help: {},
    goesTo: [],
    notTo: [],
    collects: true,
    notFor: [],
    price: { by: "order", price: { $money: [0, "GBP"] } },
    freeFrom: null,
  });
  await page.goto(`${address}/buy/${variant}`, { waitUntil: "networkidle" });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Buy it").click();
  await button("Remove one Celadon bowl").click();
  await expect(page.getByText("1 item", { exact: true })).toBeVisible();
  await button("Guest checkout").click();
  await page.getByLabel("Email address").fill("emily@home.example");
  await page.getByLabel("Name", { exact: true }).fill("Emily Carter");
  await page.getByRole("radio", { name: /Pick up/u }).check();
  await expect(page.getByRole("region", { name: "Your order" })).toHaveAttribute(
    "aria-busy",
    "false",
  );
  await staff.call("ways_to_pay.save_deposit", { from: 1250, rate: 2500 });
  await button("Pay £2.25 deposit").click();
  await expect(button("Pay £4.50 deposit")).toBeDisabled();
  await expect(page.getByRole("status").filter({ hasText: "Review your changes" })).toContainText(
    /due today.*£2\.25.*£4\.50/iu,
  );
  await page.getByRole("checkbox", { name: /£4\.50.*today/u }).check();
  await button("Pay £4.50 deposit").click();
  await expect(page.getByText("Your order: £4.50")).toBeVisible();
  await button("Pay").click();
  await page.getByRole("link", { name: "Review balance" }).click();
  await button("Pay £13.50").click();
  await button("Pay").click();
  const receipt = page.locator("dl > div").filter({ has: page.getByText("Paid", { exact: true }) });
  await expect(receipt.getByRole("definition")).toHaveText("£18.00");
  await expect(page.getByRole("link", { name: "Review balance" })).toBeHidden();
}, 60_000);

it("quotes the complete address and takes payment when the courier is the only delivery", async (context) => {
  const { address, page, staff, variant, language } = await openShop(context, 2);
  await staff.call("couriers.save", {
    sender: {
      name: "Hill Lane Pottery",
      email: "office@hill-lane.example",
      phone: "01539 555123",
      line1: "12 Mill Street",
      line2: "",
      city: "Kendal",
      region: "",
      postcode: "LA9 4AB",
      country: "GB",
    },
    boxes: [{ id: "small", name: "Small", length: 30, width: 20, height: 10, grams: 50 }],
  });
  const known = (await staff.call("shop.deliveries", {})).find(({ id }) => id === "post");
  await staff.call("shop.save_delivery", {
    id: "post",
    revision: known?.revision ?? 0,
    name: { [language]: "Courier" },
    help: {},
    goesTo: ["GB", "US"],
    notTo: [],
    collects: false,
    price: { by: "order", price: { $money: [395, "GBP"] } },
    freeFrom: null,
    notFor: [],
    carrier: {
      courier: "shippo",
      service: "Pretend Post",
      box: "small",
      gramsWithout: 300,
      charge: "carrier",
    },
  });
  await page.goto(`${address}/buy/${variant}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Buy it" }).click();
  await page.getByRole("button", { name: "Guest checkout" }).click();
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const country = field("Country");
  await field("Email address").fill("emily@home.example");
  await field("Name").fill("Emily Carter");
  // A saved address fills several fields without moving focus to them.
  await page.evaluate(() => {
    const address = {
      line1: "14 Hill Road",
      line2: "Flat 5",
      city: "Leeds",
      postcode: "LS1 1AA",
      country: "GB",
    };
    for (const [name, value] of Object.entries(address)) {
      const input = document.querySelector(`[name="${name}"]`);
      if (!(input instanceof HTMLInputElement || input instanceof HTMLSelectElement))
        throw new Error(`Missing address field ${name}`);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  const pay = page.getByRole("button", { name: "Pay £40.20" });
  await expect(pay).toBeVisible();
  await country.selectOption("US");
  await expect(field("ZIP code")).toHaveValue("");
  await expect(pay).toBeHidden();
  await country.selectOption("GB");
  await expect(field("Postcode")).toHaveValue("");
  await field("Postcode").pressSequentially("LS1 1AA");
  await field("Postcode").press("Tab");
  await pay.click();
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Thank you, Emily Carter");
  await expect(page.locator("dl").filter({ hasText: "Paid" })).toContainText("£40.20");
  await expect(page.getByText("Flat 5", { exact: true })).toBeVisible();
}, 60_000);

async function postalCheckout(context: TestContext, withSeller = false) {
  const { address, runtime, newPage, page, staff, variant, language } = await openShop(context, 1);
  if (withSeller) {
    await staff.call("invoices.save_issuer", {
      id: null,
      issuer: {
        legalName: "Hill Lane Pottery Ltd",
        legalForm: "",
        place: {
          line1: "12 Mill Street",
          line2: "",
          city: "Kendal",
          region: "",
          postcode: "LA9 4AB",
          country: "GB",
        },
        taxNumberName: "VAT",
        taxNumber: "",
        otherNumbers: [],
        footer: "",
        timeZone: "Europe/London",
        yearStarts: 4,
        invoiceFormat: "HL-",
        creditFormat: "HLC-",
        width: 4,
        keepsFor: 6,
        isMain: true,
        collects: [],
      },
      next: { invoice: null, credit_note: null },
    });
  }
  const year = new Date().getUTCFullYear() + 1;
  await staff.call("stock.expect", {
    id: crypto.randomUUID(),
    variant,
    units: 1,
    sells: true,
    day: `${year}-03-01`,
  });
  const postFor = async (pence: number) => {
    const known = (await staff.call("shop.deliveries", {})).find(({ id }) => id === "post");
    return staff.call("shop.save_delivery", {
      id: "post",
      revision: known?.revision ?? 0,
      name: { [language]: "Royal Mail" },
      help: {},
      goesTo: ["GB"],
      notTo: [],
      collects: false,
      price: { by: "order", price: { $money: [pence, "GBP"] } },
      freeFrom: null,
      notFor: [],
    });
  };
  await postFor(395);

  await page.goto(`${address}/buy/${variant}`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Buy it" }).click();
  await page.getByRole("button", { name: "Guest checkout" }).click();
  for (const [label, text] of Object.entries({
    "Email address": "emily@home.example",
    Name: "Emily Carter",
    "Street and number": "14 Hill Road",
    "Town or city": "Leeds",
    Postcode: "LS1 1AA",
  }))
    await page.getByLabel(label, { exact: true }).fill(text);
  const order = page.getByRole("region", { name: "Your order" });
  const pay = page.getByRole("button", { name: "Pay £39.95" });
  await expect(order).toHaveAttribute("aria-busy", "false");
  await expect(pay).toBeEnabled();
  return { page, newPage, runtime, staff, postFor, year, order, pay };
}

it("asks the buyer to check a new price that arrives while pressing Pay", async (context) => {
  const { page, pay, staff, postFor } = await postalCheckout(context);
  await pay.hover();
  await postFor(495);
  // Pressing Pay commits the postcode. Let its quote arrive before releasing the button.
  await page.mouse.down();
  const updated = page.getByRole("button", { name: "Pay £40.95" });
  await expect(updated).toBeVisible();
  await page.mouse.up();
  await expect(page.getByRole("alert")).toHaveText(
    "Something in your order has changed since you opened this page. Please look at it again.",
  );
  const payments = await staff.call("money.payments", { show: "all", search: null, cursor: null });
  expect(payments.items).toEqual([]);
  await expect(updated).toBeDisabled();
  await page.getByRole("checkbox", { name: /£40\.95/u }).check();
  await updated.click();
  await expect(page.getByText("Your order: £40.95")).toBeVisible();
}, 60_000);

it("requires keyboard consent before Enter can pay a changed price", async (context) => {
  const { page, pay, staff, order, postFor } = await postalCheckout(context);
  await pay.focus();
  await expect(order).toHaveAttribute("aria-busy", "false");
  await postFor(495);
  await page.keyboard.down("Enter");
  const updated = page.getByRole("button", { name: "Pay £40.95" });
  const alert = page.getByRole("alert");
  await expect(alert).toBeVisible();
  for (const target of [updated, page.getByLabel("Postcode", { exact: true })]) {
    await target.focus();
    await page.keyboard.down("Enter");
    await expect(updated).toBeDisabled();
    await expect(alert).toHaveText(
      "Something in your order has changed since you opened this page. Please look at it again.",
    );
  }
  await page.keyboard.up("Enter");
  const payments = await staff.call("money.payments", { show: "all", search: null, cursor: null });
  expect(payments.items).toEqual([]);
  await page.getByRole("checkbox", { name: /£40\.95/u }).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(updated).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your order: £40.95")).toBeVisible();
}, 60_000);

it("leads whoever has paid to the page of their order, which opens on another device too", async (context) => {
  const { page, newPage, year, order, pay, postFor } = await postalCheckout(context);
  await page.getByLabel("Postcode", { exact: true }).press("Tab");
  await expect(order).toHaveAttribute("aria-busy", "false");
  await expect(pay).toBeEnabled();
  await expect(
    page.getByText(`Celadon bowl × 1. We expect this in stock on 1 March ${year}.`, {
      exact: true,
    }),
  ).toBeVisible();
  await postFor(495);
  await pay.click();
  await expect(page.getByRole("alert")).toHaveText(
    "Something in your order has changed since you opened this page. Please look at it again.",
  );

  const plain = await newPage({
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  await plain.goto(page.url());
  await plain.getByRole("link", { name: "Check out without JavaScript" }).click();
  await expect(
    plain.getByText(`Celadon bowl × 1. We expect this in stock on 1 March ${year}.`, {
      exact: true,
    }),
  ).toBeVisible();
  await expect(plain.getByRole("button", { name: "Pay £40.95" })).toBeVisible();

  await page.getByRole("checkbox", { name: /£40\.95/u }).check();
  await page.getByRole("button", { name: "Pay £40.95" }).click();
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Thank you, Emily Carter");

  const elsewhere = await newPage();
  const answer = await elsewhere.goto(page.url());
  expect(answer?.headers()["referrer-policy"]).toBe("same-origin");
  await expect(elsewhere.getByRole("term").filter({ hasText: "Celadon bowl" })).toBeVisible();
  await expect(
    elsewhere.getByText(`Celadon bowl × 1. We expect this in stock on 1 March ${year}.`, {
      exact: true,
    }),
  ).toBeVisible();
  // The data of the page is in its HTML too.
  expect(await elsewhere.content()).not.toContain("emily@home.example");
}, 60_000);

async function companyCheckout(context: TestContext) {
  const { page, pay, runtime, staff } = await postalCheckout(context, true);
  page.setDefaultTimeout(10_000);
  const forCompany = page.getByRole("checkbox", { name: "I'm buying for a company" });
  const company = page.getByRole("group", { name: "Company details" });
  const field = (name: string) => company.getByLabel(name, { exact: true });
  await expect(company).toBeHidden();
  await forCompany.check();
  await field("Legal name").fill("Lagoon Textiles Ltd");
  await field("Street and number").fill("8 Royal Road");
  await field("VAT (optional)").fill("GB123456789");
  await field("Country of the billing address").selectOption("MU");
  await field("BRN (optional)").fill("C07012345");
  /** Pays, and gives what the order and its invoice say. */
  const finish = async () => {
    await page.getByRole("button", { name: "Pay", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Thank you, Emily Carter");
    await runtime.settle();
    const { items } = await staff.call("orders.list", { show: "all", search: null, cursor: null });
    const id = items[0]?.id ?? "";
    const [invoice] = await staff.call("invoices.about", { source: "shop", sourceId: id });
    const { document } = await staff.call("invoices.get", { id: invoice?.id ?? "" });
    const { address } = await staff.call("orders.get", { order: id });
    return { buyer: document.buyer, parcel: address?.lines };
  };
  return { page, pay, forCompany, company, field, finish };
}

it("bills a company abroad while somebody else receives the parcel", async (context) => {
  const { page, pay, forCompany, company, field, finish } = await companyCheckout(context);
  await expect(field("VAT (optional)")).toHaveValue("");
  await expect(field("Street and number")).toHaveValue("8 Royal Road");
  await page.getByLabel(/^Name of the recipient/u).fill("Sam Green");
  await expect(page.getByLabel("Country", { exact: true })).toHaveValue("GB");

  await pay.click();
  await expect(field("Town or city")).toBeFocused();
  await expect(company).toContainText("Please fill this in.");
  await field("Town or city").fill("Port Louis");
  await forCompany.uncheck();
  await expect(company).toBeHidden();
  await forCompany.check();
  await expect(field("BRN (optional)")).toHaveValue("C07012345");

  await pay.click();
  expect(await finish()).toEqual({
    parcel: ["Sam Green", "14 Hill Road", "Leeds", "LS1 1AA", "United Kingdom"],
    buyer: {
      kind: "business",
      name: "Lagoon Textiles Ltd",
      place: {
        line1: "8 Royal Road",
        line2: "",
        city: "Port Louis",
        region: "",
        postcode: "",
        country: "MU",
      },
      taxNumber: null,
      otherNumbers: [{ name: "BRN", number: "C07012345" }],
    },
  });
}, 60_000);

it("bills the buyer after they return from payment and remove their company", async (context) => {
  const { page, pay, forCompany, field, finish } = await companyCheckout(context);
  await field("Town or city").fill("Port Louis");
  const checkout = page.url();
  await pay.click();
  await expect(page.getByRole("button", { name: "Pay", exact: true })).toBeVisible();

  await page.goto(checkout, { waitUntil: "networkidle" });
  await expect(forCompany).toBeChecked();
  await expect(field("Country of the billing address")).toHaveValue("MU");
  await expect(field("BRN (optional)")).toHaveValue("C07012345");
  await forCompany.uncheck();
  await pay.click();
  expect((await finish()).buyer).toMatchObject({ kind: "individual", name: "Emily Carter" });
}, 60_000);
