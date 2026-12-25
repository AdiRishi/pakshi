// Names of the approved SDK that the branches for payments and the shop bring. Delete this file, and
// the line in write-project.ts that copies it, when they are in.
import type { Site, SiteDefinition } from "pakshi";
import type { ReactNode } from "react";

declare module "pakshi/testing" {
  interface TestSite<S extends Pick<Site<SiteDefinition>, "now">> {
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
