import { expect, type Locator, type Page, type Route } from "@playwright/test";
import { it } from "vitest";

import {
  addJumper,
  delayRequest,
  loseReply,
  messagesOn,
  openPage,
  openStudio,
  order,
  settle,
  staff,
} from "./school";

const phone = { width: 390, height: 844 };

async function openInventory(page: Page) {
  await page.goto(new URL("/studio/inventory", page.url()).href);
  await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
}
async function openCount(page: Page) {
  await openInventory(page);
  await page.getByRole("link", { name: "Count stock" }).click();
  await expect(page.getByRole("heading", { name: "Count stock", level: 1 })).toBeVisible();
}

async function openWithLateAvailability(page: Page, item: Locator) {
  const availability = Promise.withResolvers<Route>();
  let held = false;
  await page.route("**/staff/call", (route) => {
    if (held || !route.request().postData()?.includes('"stock.of"')) return route.continue();
    held = true;
    availability.resolve(route);
  });
  await item.click();
  const request = await availability.promise;
  const response = await request.fetch();
  return () => request.fulfill({ response });
}

const choose = async (within: Page | Locator, page: Page, field: string, option: string) => {
  await within.getByRole("combobox", { name: field }).click();
  await page.getByRole("option", { name: option }).click();
};
const saved = async (page: Page) =>
  expect(messagesOn(page).getByText("Saved", { exact: true }).last()).toBeVisible();
const paste = async (field: Locator, text: string) =>
  field.evaluate((input, copied) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", copied);
    input.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
    );
  }, text);

it("moves a scanner to the first size of the product it found", async () => {
  await addJumper("Alpine jumper", 5);
  await addJumper("Bristol jumper", 8);
  await settle();
  const page = await openStudio(phone);
  await openCount(page);
  await expect(page.getByRole("textbox", { name: "Counted: Alpine jumper, S" })).toBeVisible();
  const search = page.getByRole("searchbox", { name: /^Search by name/u });
  await search.fill("Bristol");
  await search.press("Enter");
  await expect(page.getByRole("textbox", { name: "Counted: Bristol jumper, S" })).toBeFocused();
});

it("counts the stock with the keyboard while somebody buys", async () => {
  const { product, small } = await addJumper("Summer shirt", 5);
  await settle();
  const page = await openStudio();
  await openCount(page);
  const input = (size: string) =>
    page.getByRole("textbox", { name: `Counted: Summer shirt, ${size}` });
  await input("S").fill("10");
  await input("S").press("Enter");
  await page.keyboard.type("7");
  await page.keyboard.press("Tab");
  // One of the 10 on the shelf is sold before they save. It is still there.
  await order([small]);
  await page.getByRole("button", { name: "Save 2 numbers" }).click();
  await saved(page);
  expect(await staff.call("stock.of", { products: [product] })).toMatchObject([
    { onShelf: 10, free: 9 },
    { onShelf: 7, free: 7 },
  ]);
});

it("pastes warning numbers for several sizes and clears one to follow the shop", async () => {
  const { product } = await addJumper("Linen jacket", 5);
  await settle();
  const page = await openStudio(phone);
  await openCount(page);
  await choose(page, page, "What happened?", "Low stock warnings");
  const small = page.getByRole("textbox", { name: "Warn below: Linen jacket, S" });
  const save = page.getByRole("button", { name: "Save warnings" });
  await page.getByRole("textbox", { name: "Shop default" }).fill("6");
  await paste(small, "5\n10");
  await save.click();
  await saved(page);
  await expect(small).toHaveValue("5");
  const stock = () => staff.call("stock.of", { products: [product] });
  expect(await stock()).toMatchObject([
    { lowAt: 5, isLow: false },
    { lowAt: 10, isLow: true },
  ]);
  await small.fill("");
  await small.press("Tab");
  await save.click();
  await expect(save).toBeHidden();
  expect(await stock()).toMatchObject([
    { lowAt: null, isLow: true },
    { lowAt: 10, isLow: true },
  ]);
});

it("shows how many sets can be sold across two warehouses after a damaged transfer", async () => {
  const { small } = await addJumper("Harbour coat", 6);
  const { product: set, small: kit } = await addJumper("Winter set", 0);
  await settle();
  const page = await openStudio();
  await openPage(page, "Settings");
  await page
    .getByRole("main")
    .getByRole("link", { name: /^Locations/u })
    .click();
  await page.getByRole("link", { name: "New location" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Bristol warehouse");
  await page.getByRole("checkbox", { name: "It has an address" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("link", { name: "Bristol warehouse" }).click();

  // Four of six leave, three arrive and one of them is damaged.
  await openInventory(page);
  await page.getByRole("link", { name: "Harbour coat, S" }).click();
  await expect(page.getByRole("heading", { name: "Harbour coat, S", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "Transfer", exact: true }).click();
  await page.getByRole("textbox", { name: "How many?: Harbour coat, S" }).fill("4");
  await page.getByRole("button", { name: "Send transfer" }).click();
  await expect(
    page.getByRole("heading", { name: "Main to Bristol warehouse", level: 1 }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Received" }).fill("2");
  await page.getByRole("textbox", { name: "Damaged" }).fill("1");
  await page.getByRole("button", { name: "Save receipt" }).click();
  await expect(page.getByText("Partly received")).toBeVisible();
  expect(await staff.call("stock.item", { item: small })).toMatchObject({
    free: 4,
    levels: [{ onShelf: 2 }, { onShelf: 2, inTransit: 1 }],
  });
  await page.getByRole("checkbox", { name: "Nothing else is coming" }).click();
  await page.getByRole("button", { name: "Save receipt" }).click();
  await expect(page.getByText("Received, 2 short")).toBeVisible();

  // The set takes two coats and a box, which nobody sells alone.
  await page.goto(new URL(`/studio/inventory/${kit}`, page.url()).href);
  await page.getByRole("button", { name: "What it uses" }).click();
  const recipe = page.getByRole("dialog", { name: "What it uses" });
  const add = recipe.getByRole("combobox", { name: "Add an item" });
  await expect(add).toBeVisible();
  const search = Promise.withResolvers<Route>();
  const created = Promise.withResolvers<void>();
  await page.route("**/staff/call", async (route) => {
    const body = route.request().postData();
    if (body?.includes('"stock.items"') && body.includes('"Harbour coat, S"')) {
      search.resolve(route);
      return;
    }
    if (body?.includes('"stock.create_item"')) await created.promise;
    await route.continue();
  });
  await add.fill("Harbour coat, S");
  const pending = await search.promise;
  await expect(page.getByText("Searching…", { exact: true })).toBeVisible();
  await expect(page.getByRole("option", { name: "Add “Harbour coat, S”" })).toHaveCount(0);
  await pending.continue();
  await page.getByRole("option", { name: "Harbour coat, S", exact: true }).click();
  await recipe.getByRole("textbox", { name: "Pieces for one: Harbour coat, S" }).fill("2");
  await add.fill("Gift box");
  await page.getByRole("option", { name: "Add “Gift box”" }).click();
  await recipe.getByRole("button", { name: "Leave out Winter set, S" }).click();
  const save = recipe.getByRole("button", { name: "Save what it uses" });
  await expect(save).toBeDisabled();
  created.resolve();
  await expect(recipe.getByRole("button", { name: "Leave out Gift box" })).toBeVisible();
  await expect(recipe.getByRole("button", { name: "Leave out Winter set, S" })).toHaveCount(0);
  await save.click();
  await saved(page);

  await openInventory(page);
  await page.getByRole("radio", { name: "Not counted" }).click();
  const reply = await openWithLateAvailability(page, page.getByRole("link", { name: "Gift box" }));
  await page.getByRole("button", { name: "Count: Bristol warehouse" }).click();
  const count = page.getByRole("dialog", { name: "Adjust stock" });
  await count.getByRole("textbox", { name: "Counted" }).fill("5");
  await count.getByRole("button", { name: "Save count" }).click();
  const bristol = page
    .getByRole("row", { includeHidden: true })
    .filter({ hasText: "Bristol warehouse" });
  await expect(bristol).toContainText("5");
  await reply();
  await expect(count).toBeHidden();
  await expect(page.getByRole("list", { name: "Sold as" })).toContainText("2 can be sold");
  expect(await staff.call("stock.of", { products: [set] })).toMatchObject([
    { variant: kit, components: expect.arrayContaining([{ item: small, units: 2 }]), sellable: 2 },
    { sellable: 0 },
  ]);
});

it("shows the new availability after going back while a count saves", async () => {
  await addJumper("Wool coat", 5);
  await settle();
  const page = await openStudio();
  await openInventory(page);
  const item = page.getByRole("link", { name: "Wool coat, S" });
  const reply = await openWithLateAvailability(page, item);
  const saving = Promise.withResolvers<Route>();
  await page.route("**/staff/call", (route) => {
    if (!route.request().postData()?.includes('"stock.count_level"')) return route.continue();
    saving.resolve(route);
  });
  await page.getByRole("button", { name: "Adjust stock" }).click();
  const count = page.getByRole("dialog", { name: "Adjust stock" });
  await count.getByRole("textbox", { name: "Counted" }).fill("8");
  await count.getByRole("button", { name: "Save count" }).click();
  const request = await saving.promise;
  await page.goBack();
  await expect(item).toBeVisible();
  await request.continue();
  await saved(page);
  await reply();
  await item.click();
  await expect(page.getByRole("list", { name: "Sold as" })).toContainText("8 can be sold");
});

const warehouse = {
  id: "kendal",
  revision: 0,
  name: "Kendal warehouse",
  active: true,
  pickup: true,
  instructions: null,
  address: {
    name: "Warehouse",
    phone: "",
    line1: "12 Mill Street",
    line2: "",
    city: "Kendal",
    postcode: "LA9 4AB",
    country: "GB",
    region: "",
  },
};

async function openWarehouse(size?: typeof phone) {
  const page = await openStudio(size);
  await page.goto(new URL("/studio/settings/locations/kendal", page.url()).href);
  return {
    page,
    flat: page.getByRole("textbox", { name: "Flat, floor or building" }),
    save: page.getByRole("button", { name: "Save", exact: true }),
  };
}

it("keeps the draft when a colleague saves a different pickup unit", async () => {
  const location = await staff.call("stock.save_location", warehouse);
  const { page, flat, save } = await openWarehouse(phone);
  await flat.fill("Unit 13");
  await staff.call("stock.save_location", {
    ...location,
    address: { ...warehouse.address, line2: "Unit 12" },
  });
  await save.click();
  await expect(page.getByText(/Someone changed this location/u)).toBeVisible();
  await expect(flat).toHaveValue("Unit 13");
  await page.getByRole("button", { name: "Use saved value" }).click();
  await expect(flat).toHaveValue("Unit 12");
});

it("keeps the latest pickup contact when staff retry an address edit", async () => {
  const location = await staff.call("stock.save_location", warehouse);
  const { page, flat, save } = await openWarehouse();
  await flat.fill("Unit 13");
  const contact = { name: "Mira", phone: "07700 900123" };
  await staff.call("stock.save_location", {
    ...location,
    address: { ...warehouse.address, line2: "Unit 13", ...contact },
  });
  await save.click();
  await expect(page.getByText(/Someone changed this location/u)).toBeVisible();
  await flat.fill("Unit 14");
  await save.click();
  await expect(save).toBeHidden();
  expect(await staff.call("stock.locations", {})).toContainEqual({
    ...warehouse,
    revision: 3,
    address: { ...warehouse.address, line2: "Unit 14", ...contact },
  });
});

it("recognises a saved pickup address after a lost reply and postcode formatting", async () => {
  await staff.call("stock.save_location", warehouse);
  const { page, flat, save } = await openWarehouse();
  const postcode = page.getByRole("textbox", { name: "Postcode" });
  await flat.fill(" Unit 13 ");
  await postcode.fill("gb-la94ab");
  await loseReply(page, "stock.save_location");
  await save.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  await save.click();
  await expect(messagesOn(page).getByText("Location saved").last()).toBeVisible();
  await expect(save).toBeHidden();
  await expect(flat).toHaveValue("Unit 13");
  await expect(postcode).toHaveValue("LA9 4AB");
  expect(await staff.call("stock.locations", {})).toContainEqual({
    ...warehouse,
    revision: 2,
    address: { ...warehouse.address, line2: "Unit 13" },
  });
});

it("keeps a colleague's pickup instructions and a later edit when a saved address lost its reply", async () => {
  await staff.call("stock.save_location", warehouse);
  const { page, flat, save } = await openWarehouse();
  await flat.fill("Unit 13");
  await loseReply(page, "stock.save_location");
  await save.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  const stored = async () =>
    (await staff.call("stock.locations", {})).find(({ id }) => id === warehouse.id);
  const saved = await stored();
  if (!saved) throw new Error("Missing warehouse");
  await staff.call("stock.save_location", { ...saved, instructions: "Ring the bell" });

  const name = page.getByRole("textbox", { name: "Name", exact: true }).first();
  await name.fill("Kendal depot");
  await save.click();
  await expect(page.getByText(/An earlier save of this location worked/u)).toBeVisible();
  await expect(name).toHaveValue("Kendal depot");
  await expect(flat).toHaveValue("Unit 13");
  expect(await stored()).toMatchObject({ revision: 3, name: "Kendal warehouse" });
  await save.click();
  await expect(save).toBeHidden();
  expect(await stored()).toMatchObject({
    revision: 4,
    name: "Kendal depot",
    instructions: "Ring the bell",
    address: { line2: "Unit 13" },
  });
});

it("offers pickup at a warehouse that already sends orders", async () => {
  await staff.call("stock.save_location", warehouse);
  await staff.call("shop.save_delivery", {
    id: "drivers",
    revision: 0,
    name: { "en-GB": "Our drivers" },
    help: {},
    collects: false,
    location: "kendal",
    goesTo: ["GB"],
    notTo: [],
    notFor: [],
    price: { by: "order", price: { $money: [395, "GBP"] } },
    freeFrom: null,
  });
  const { page } = await openWarehouse();
  await page.getByRole("link", { name: "Add it to a way of delivery" }).click();
  await expect(page.getByRole("combobox", { name: "Where they collect it" })).toHaveText(
    "Kendal warehouse",
  );
});

it("returns to the checked item on page two of a filtered inventory", async () => {
  for (let size = 100; size <= 150; size++)
    await staff.call("stock.create_item", { name: `Ribbon ${size} cm`, once: crypto.randomUUID() });

  const page = await openStudio();
  await page.goto(new URL("/studio/inventory?list=uncounted&q=Ribbon", page.url()).href);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const checked = page.getByRole("checkbox", { name: "Select Ribbon 150 cm" });
  const item = page.getByRole("link", { name: "Ribbon 150 cm" });
  await checked.click();
  await item.click();
  await page.getByRole("main").getByRole("link", { name: "Inventory", exact: true }).click();
  await expect(checked).toBeChecked();
  await expect(item).toBeFocused();
  await expect(page.getByRole("radio", { name: "Not counted" })).toBeChecked();
  await expect(page.getByRole("searchbox", { name: /^Search by name/u })).toHaveValue("Ribbon");
});

it("receives both sizes once when the second stock adjustment loses its reply", async ({
  onTestFinished,
}) => {
  const { product, small, medium } = await addJumper("Heather pullover", 5);
  await settle();
  const page = await openStudio();
  onTestFinished(() => page.context().close());
  await openCount(page);
  await choose(page, page, "What happened?", "Some came in");
  const search = page.getByRole("searchbox", { name: /^Search by name/u });
  await search.fill("Heather pullover");
  await search.press("Enter");
  const units = (size: string) =>
    page.getByRole("textbox", { name: `Came in: Heather pullover, ${size}` });
  await units("S").fill("3");
  await units("M").fill("7");
  await loseReply(page, "stock.adjust", { about: medium });
  await page.getByRole("button", { name: "Save 2 numbers" }).click();
  const retry = page.getByRole("button", { name: "Save 1 number" });
  await expect(retry).toBeEnabled();
  await expect(units("S")).toHaveValue("");
  await expect(units("M")).toHaveValue("7");
  const stock = () => staff.call("stock.of", { products: [product] });
  const received = [
    { variant: small, onShelf: 8 },
    { variant: medium, onShelf: 12 },
  ];
  expect(await stock()).toMatchObject(received);
  await retry.click();
  await saved(page);
  await expect(units("M")).toHaveValue("");
  expect(await stock()).toMatchObject(received);
});

it("knows a lost delivery after fifty others, also when Studio can't read the item again", async () => {
  const { id } = await staff.call("stock.create_item", { name: "Scarf", once: "scarf" });
  const receive = (once: string, units: number) =>
    staff.call("stock.adjust", {
      once,
      location: "main",
      reason: "received",
      lines: [{ item: id, units }],
      note: null,
    });
  const page = await openStudio();
  await page.goto(new URL(`/studio/inventory/${id}`, page.url()).href);
  await page.getByRole("button", { name: "Adjust stock" }).click();
  const dialog = page.getByRole("dialog", { name: "Adjust stock" });
  await choose(dialog, page, "What happened?", "Some came in");
  const units = dialog.getByRole("textbox", { name: "Came in" });
  const save = dialog.getByRole("button", { name: "Save" });
  await units.fill("2");
  await loseReply(page, "stock.adjust");
  await save.click();
  await expect(dialog).toContainText("Check your connection");
  for (let n = 0; n < 50; n++) await receive(`other-${n}`, 1);

  await units.fill("9");
  await page.route("**/staff/call", (route) =>
    route.request().postData()?.includes('"call":"stock.item"') ? route.abort() : route.fallback(),
  );
  await save.click();
  await expect(dialog).toContainText("Your earlier number was saved after all.");
  await expect(units).toHaveValue("");
  const onHand = async () => (await staff.call("stock.item", { item: id })).levels[0]?.onShelf;
  expect(await onHand()).toBe(52);
  await page.unrouteAll();
  await units.fill("3");
  await save.click();
  await expect(dialog).toBeHidden();
  expect(await onHand()).toBe(55);
});

it("shows a delivery that was saved when staff close its dialog without an answer", async () => {
  const { id } = await staff.call("stock.create_item", { name: "Scarf", once: "scarf" });
  const page = await openStudio();
  await page.goto(new URL(`/studio/inventory/${id}`, page.url()).href);
  await page.getByRole("button", { name: "Adjust stock" }).click();
  const dialog = page.getByRole("dialog", { name: "Adjust stock" });
  await choose(dialog, page, "What happened?", "Some came in");
  await dialog.getByRole("textbox", { name: "Came in" }).fill("2");
  await loseReply(page, "stock.adjust");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toContainText("Check your connection");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Leave", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Nothing has happened yet")).toBeHidden();
  await expect(page.getByRole("main")).not.toContainText("Not counted");
});

it("takes off damaged pieces once when a request arrives after its correction was refused", async () => {
  const { id } = await staff.call("stock.create_item", { name: "Scarf", once: "scarf" });
  await staff.call("stock.adjust", {
    once: "start",
    location: "main",
    reason: "received",
    lines: [{ item: id, units: 5 }],
    note: null,
  });
  const onHand = async () => (await staff.call("stock.item", { item: id })).levels[0]?.onShelf;
  const page = await openStudio();
  await openCount(page);
  await choose(page, page, "What happened?", "Some are damaged");
  const units = page.getByRole("textbox", { name: "Damaged: Scarf" });
  const save = page.getByRole("button", { name: "Save 1 number" });
  const arrive = await delayRequest(page, "stock.adjust");
  await units.fill("2");
  await save.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();

  await units.fill("9");
  await save.click();
  await expect(page.getByText(/An earlier try got no answer/u)).toBeVisible();
  expect(await onHand()).toBe(5);
  expect(await arrive()).toEqual({ ok: null });
  expect(await onHand()).toBe(3);

  await units.fill("3");
  await save.click();
  await expect(page.getByText(/Your earlier number was saved after all/u)).toBeVisible();
  expect(await onHand()).toBe(3);
});

it("adds a second delivery of the same size after staff have seen that the first was saved", async () => {
  const create = (name: string) => staff.call("stock.create_item", { name, once: name });
  const { id } = await create("Scarf");
  await create("Woolly hat");
  const page = await openStudio();
  await openCount(page);
  await choose(page, page, "What happened?", "Some came in");
  const scarf = page.getByRole("textbox", { name: "Came in: Scarf" });
  const save = page.getByRole("button", { name: "Save 1 number" });
  await loseReply(page, "stock.adjust");
  await scarf.fill("5");
  await save.click();
  await expect(page.getByText(/Check your connection/u)).toBeVisible();
  await expect(page.getByRole("row", { name: /Scarf/u })).toContainText("5");
  await scarf.fill("");
  const hat = page.getByRole("textbox", { name: "Came in: Woolly hat" });
  await hat.fill("1");
  await save.click();
  await expect(hat).toHaveValue("");

  await scarf.fill("5");
  await save.click();
  await expect(scarf).toHaveValue("");
  expect(await staff.call("stock.item", { item: id })).toMatchObject({ levels: [{ onShelf: 10 }] });
});

it("finds the 24th item that fits a search for a set", async () => {
  const names = Array.from({ length: 12 }, (_, at) => `Mug ${String.fromCodePoint(65 + at)}`);
  for (const name of names) await addJumper(name, 5);
  const { small: kit } = await addJumper("Tea set", 0);
  await settle();
  const page = await openStudio();
  await page.goto(new URL(`/studio/inventory/${kit}`, page.url()).href);
  await page.getByRole("button", { name: "What it uses" }).click();
  const recipe = page.getByRole("dialog", { name: "What it uses" });
  await recipe.getByRole("combobox", { name: "Add an item" }).fill("Mug");
  const options = page.getByRole("option", { name: /^Mug ., / });
  await expect(options).toHaveCount(20);
  await options.last().scrollIntoViewIfNeeded();
  await expect(options).toHaveCount(24);
  const found = await options.evaluateAll((all) => all.map((one) => one.textContent));
  expect(new Set(found).size).toBe(24);
});
