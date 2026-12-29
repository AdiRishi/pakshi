import { expect } from "@playwright/test";
import { it } from "vitest";

import {
  addPerson,
  emails,
  openBrowser,
  settle,
  staff,
  startSale,
} from "../integration/node/studio/school";

it("returns a parent to the membership they started paying for after email sign-in", async () => {
  const buyer = { name: "Ada Okafor", email: "ada@example.com" };
  await addPerson(buyer);
  const {
    items: [parent],
  } = await staff.call("accounts.list", { search: buyer.email, cursor: null });
  if (!parent) throw new Error("Ada is missing from the school directory.");
  const { id, url } = await startSale({
    title: "Friend of the school",
    every: "month",
    amount: 800,
    opens: { articles: "all" },
    buyer,
  });
  const page = await openBrowser();
  await page.goto(url);
  await page.getByLabel("Email address").fill(buyer.email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const field = page.getByLabel("Code", { exact: true });
  await expect(field).toBeVisible();
  await settle();
  const message = (await emails()).find(({ to }) => to === buyer.email);
  const code = /^\d{4} \d{4}/u.exec(message?.subject ?? "");
  if (!code) throw new Error("Ada did not receive a sign-in code.");
  await field.fill(code[0]);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByText("Friend of the school", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pay £8.00" }).click();
  await page.getByRole("button", { name: "Pay", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Welcome to Mill Street School" })).toBeVisible();
  await settle();
  expect(await staff.call("money.payment", { id })).toMatchObject({
    accountId: parent.id,
    standing: "paid",
    amount: { $money: [800, "GBP"] },
  });
});
