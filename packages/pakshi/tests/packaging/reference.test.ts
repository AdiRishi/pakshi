import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

function page(file: string) {
  return readFileSync(join(import.meta.dirname, "../../dist/docs/reference", file), "utf8");
}

it("shows how to keep an owned journal out of Studio without hiding bookings", () => {
  const options = page("definitions.md");
  expect(options).toMatch(/staff\?: [^\n]*"hidden"/u);
  expect(options).toMatch(/whenAccountDeleted\?: [^\n]*"delete"/u);

  const permissions = page("permissions.md");
  expect(permissions).toContain('staff: "hidden"');
  expect(permissions).toContain("bookings.edit");
  expect(permissions).not.toContain("journals.read");
  expect(page("system.md")).toContain("site.system.data.bookings.list(");
  expect(page("methods.md")).not.toContain("site.data.bookings.list(");
});

it("gives the buyer's checkout calls, the stale quote input and the paid event", () => {
  const methods = page("methods.md");
  expect(methods).toContain("site.shop.checkout.start(");
  expect(methods).toMatch(/site\.shop\.checkout\.open\(.*CheckoutChoice.*OpenedCheckout \| null/u);
  const choice = result("CheckoutChoice");
  expect(choice).toContain("previousSeen?: string");
  expect(choice).toContain("billingCountry?: string");
  expect(methods).toMatch(/site\.shop\.checkout\.place\(.*seen: string/u);
  expect(page("system.md")).not.toContain("site.system.shop.checkout.");
  expect(page("events.md")).toMatch(/order\.paid.*\border\b/u);
});

it("names the public staff imports and the inputs for a record action", () => {
  const imports = page("imports.md");
  expect(imports).toContain("pakshi/staff");
  expect(imports).toContain("createStaffClient(");
  expect(imports).toContain("`StaffClient`");
  expect(imports).not.toContain("createBrowserClient");
  expect(page("staff.md")).toMatch(
    /records\.run_action.*collection: string.*action: string.*version\?: string/u,
  );
});

it("includes the arguments and flags for nested CLI commands", () => {
  expect(page("cli.md")).toMatch(/pakshi domain add .*<hostname>[^#]*--main\b/u);
});

function result(name: string) {
  return page("values.md")
    .split("## `" + name + "`")[1]
    ?.split("\n## ")[0];
}

function field(value: string, name: string) {
  return result(value)
    ?.split(/^- /mu)
    .map((entry) => entry.replaceAll(/\s+/gu, " "))
    .find((entry) => entry.startsWith("`" + name + ":"));
}

it("shows which ID identifies a line within an order", () => {
  expect(field("Order", "lines")).toMatch(/\bid:\s*string\b/u);
});

it.each(["Payment", "Subscription"])("shows the amount and access IDs returned by a %s", (name) => {
  expect(field(name, "amount")).toMatch(/:\s*Money\b/u);
  expect(field(name, "opens")).toMatch(/\[\w+: string\]: readonly string\[\]/u);
});
