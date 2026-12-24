import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { launch, test } from "../installed-site.ts";
import { verificationEmail } from "../visitor.ts";

const run = promisify(execFile);
const member = "member@example.com";

const config = `import { access } from "@pakshi/access";
import { auth } from "@pakshi/auth";
import { customers } from "@pakshi/customers";
import { email } from "@pakshi/email";
import { checkout, libraryPass, personalAccess } from "@pakshi/payments";
import { subscriptions } from "@pakshi/subscriptions";
import { defineSite } from "pakshi";

export default defineSite({
  modules: {
    auth: auth(),
    customers: customers(),
    email: email(),
    access: access(),
    subscriptions: subscriptions(),
    checkout: checkout({
      returnPath: "/library",
      tax: { mode: "inclusive", rates: { standard: 2000 } },
      offers: {
        recording: {
          title: "Harbour Loop",
          amount: 800,
          currency: "GBP",
          taxClass: "standard",
          fulfilment: personalAccess("harbour-loop"),
        },
        monthly: {
          title: "Every walk for a month",
          amount: 1200,
          currency: "GBP",
          taxClass: "standard",
          fulfilment: libraryPass("library", 1, ["harbour-loop", "salt-marsh"]),
        },
      },
    }),
  },
});
`;

/** Sells both offers from plain routes, so nothing else in the starter is involved. */
const routes = `    const site = createClient(config, this.env, { cookie: request.headers.get("cookie") ?? "" });
    if (pathname.startsWith("/__pakshi/auth/")) return site.auth.handle(request);
    if (pathname === "/buy/recording") {
      const recipient = await site.auth.requireUser();
      return Response.json(
        await site.checkout.start({ offer: "recording", idempotencyKey: "recording", recipient }),
      );
    }
    if (pathname === "/buy/monthly") {
      const subscriber = await site.auth.requireUser();
      return Response.json(
        await site.checkout.start({ offer: "monthly", idempotencyKey: "monthly", subscriber }),
      );
    }
    if (pathname === "/library") {
      const walks = await site.access.hasMany(["harbour-loop", "salt-marsh"]);
      const passes = await site.subscriptions.list();
      return Response.json({ walks: [...walks], passes: passes.map(({ status }) => status) });
    }
`;

test("a membership site without Commerce or Orders sells a recording and a pass", async ({
  createSite,
  page,
}) => {
  test.setTimeout(180_000);
  const cwd = await createSite("membership");
  const modules = ["access", "auth", "customers", "email", "payments", "subscriptions"].map(
    (name) => "@pakshi/" + name,
  );
  await run("pnpm", ["add", "--prefer-offline", ...modules], { cwd });
  await writeFile(join(cwd, "pakshi.config.ts"), config);
  const worker = join(cwd, "src/worker.ts");
  const source = (await readFile(worker, "utf8"))
    .replace('import { previewDraft } from "./preview";\n', "")
    .replace(/ {4}const site = createClient[\s\S]*?previewDraft.*\n/u, routes);
  await writeFile(worker, source);
  await writeFile(
    join(cwd, "src/routes/index.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";
     export const Route = createFileRoute("/")({ component: () => <h1>Members</h1> });`,
  );
  for (const unused of ["scripts", "src/collections", "src/components", "src/preview.tsx"])
    await rm(join(cwd, unused), { recursive: true });
  await rm(join(cwd, "src/services.ts"));
  await run("pnpm", ["check"], { cwd });

  await using site = await launch(cwd, "--built");
  const at = (path: string) => new URL(path, site.site).href;
  async function post(path: string, data: Record<string, string> = {}) {
    const response = await page.request.post(at(path), { data, headers: { Origin: site.site } });
    await expect(response).toBeOK();
    return response.json();
  }
  const library = async () => (await page.request.get(at("/library"))).json();

  await post("/__pakshi/auth/email-otp/send-verification-otp", { email: member, type: "sign-in" });
  const { code } = await verificationEmail(site.staff, member);
  await post("/__pakshi/auth/sign-in/email-otp", { email: member, otp: code });
  expect(await library()).toEqual({ walks: [], passes: [] });

  async function buy(offer: string, title: string) {
    const purchase = await post("/buy/" + offer);
    expect(purchase).toMatchObject({ status: "ready", action: { kind: "hosted" } });
    await page.goto(purchase.action.url);
    await expect(page.getByText(title)).toBeVisible();
    await page.getByRole("button", { name: "Simulate payment" }).click();
    await page.waitForURL(at("/library"));
  }
  await buy("recording", "Harbour Loop");
  await expect.poll(library).toEqual({ walks: ["harbour-loop"], passes: [] });
  await buy("monthly", "Every walk for a month");
  await expect.poll(library).toEqual({ walks: ["harbour-loop", "salt-marsh"], passes: ["active"] });
});
