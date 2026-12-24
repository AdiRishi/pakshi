import { expect } from "@playwright/test";

import { acceptInvitation, launch, test } from "../installed-site.ts";
import { photo } from "./photo.ts";

test("staff write a walk with a photo, preview it, publish it and translate it", async ({
  weekendWalks,
  page: owner,
  context,
  browser,
}) => {
  await using run = await launch(weekendWalks, "--fresh", "--built", "--owner=owner@example.com");
  await acceptInvitation(owner, run.inviteFile);
  const field = (label: string) => owner.getByLabel(label, { exact: true });
  const press = (name: string) => owner.getByRole("button", { name, exact: true }).click();
  const publish = async () => {
    await press("Review and publish");
    await press("Publish");
    await expect(owner.getByText("Published", { exact: true }).first()).toBeVisible();
  };
  await owner.getByRole("link", { name: "Images", exact: true }).click();
  const jetty = { ...(await photo(owner, 1440)), name: "jetty.png" };
  await owner.locator('input[type="file"]').first().setInputFiles(jetty);
  await owner.getByRole("dialog").getByRole("textbox").first().fill("The west jetty");
  await press("Upload 1 image");
  await expect(owner.getByRole("link", { name: "The west jetty" })).toBeVisible();

  await owner.getByRole("link", { name: "Walks", exact: true }).click();
  await owner.getByRole("link", { name: "New entry" }).click();
  await field("Title").fill("Ferry walk");
  await field("Start").fill("2099-05-14T09:30");
  await field("Meeting point").fill("West jetty");
  await field("Web address").fill("ferry-walk");
  await press("Photo, Choose an image");
  await owner
    .getByRole("dialog")
    .getByRole("button", { name: /west jetty/u })
    .click();
  await field("Photo description").fill("The jetty at dawn");
  const opened = context.waitForEvent("page");
  await press("Preview");
  await using preview = await opened;
  await expect(preview.getByRole("heading", { name: "Ferry walk" })).toBeVisible();
  await expect(preview.getByRole("img", { name: "The jetty at dawn" })).toBeVisible();
  await publish();

  await owner.getByRole("link", { name: /French/ }).click();
  await expect(field("Web address")).toHaveValue("ferry-walk");
  await field("Title").fill("Le bac");
  await field("Meeting point").fill("Jetée ouest");
  await publish();

  await using visitor = await browser.newPage({ baseURL: run.site });
  await visitor.goto("/en/walks/ferry-walk");
  const image = visitor.getByRole("img", { name: "The jetty at dawn" });
  await image.evaluate((shown: HTMLImageElement) => shown.decode());
  await visitor.getByRole("link", { name: "Français" }).click();
  await expect(visitor.getByRole("heading", { name: "Le bac" })).toBeVisible();
  await expect(visitor.getByText("Jetée ouest", { exact: true }).first()).toBeVisible();
});
