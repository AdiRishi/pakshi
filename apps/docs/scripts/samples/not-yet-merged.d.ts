// Names of the approved SDK that other branches are building. Delete each one when its branch is in:
// `publish`, `press` and `report` come with `feat/staff-data`, and the rest with the payments.
import type { Money, Site, SiteDefinition } from "pakshi";
import type { ReactNode } from "react";

interface Values {
  readonly [field: string]: Value;
}
type Value = string | number | boolean | Date | File | Money | null | readonly (string | Values)[];

declare module "pakshi/testing" {
  interface TestSite<S extends Pick<Site<SiteDefinition>, "now">> {
    /** Publishes an entry as a member of staff would. */
    publish(
      collection: string,
      values: Values,
      options?: { language: string },
    ): Promise<{ id: string }>;
    /** Presses a button in Studio, and returns what it says. */
    press(
      collection: string,
      action: string,
      recordId: string,
      input?: Values,
    ): Promise<string | null>;
    /** The rows of a report, as staff see them. */
    report(name: string): Promise<readonly Values[]>;
    /** What the buyer does on the payment page. It returns when the handlers have run. */
    pay(url: string, outcome?: "paid" | "declined" | "cancelled"): Promise<{ returnedTo: string }>;
    /** Gives the money back, as staff would. */
    refund(paymentId: string): Promise<void>;
    /** The simulated bank refuses renewals from now on. */
    declineRenewals(): void;
  }
}

declare module "pakshi/react" {
  function Payment(): ReactNode;
  function Checkout(): ReactNode;
}
