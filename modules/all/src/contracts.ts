import type { access } from "@repo/access/contract";
import type { accounts, groups, limits } from "@repo/accounts/contract";
import type { data, drafts, events, forms, menus } from "@repo/data/contract";
import type { DataStaffCall } from "@repo/data/contract/staff";
import type { email } from "@repo/email/contract";
import type { files } from "@repo/files/contract";
import type { invoices } from "@repo/invoices/contract";
import type { CallsOf, SiteOperationsOf, StaffOperationsOf } from "@repo/module/contract";
import type { payments } from "@repo/payments/contract";
import type { money } from "@repo/payments/contract/staff";
import type { search } from "@repo/search/contract";
import type { pricing, ShopCalls } from "@repo/shop/contract";
import type { catalogue } from "@repo/shop/contract/catalogue";
import type { couriers } from "@repo/shop/contract/couriers";
import type { orders } from "@repo/shop/contract/orders";
import type { deliverySettings, salesReports, ShopStaffCalls } from "@repo/shop/contract/staff";
import type { waysToPay } from "@repo/shop/contract/staff/ways";
import type { stock } from "@repo/shop/contract/stock";
import type { taxes } from "@repo/shop/contract/taxes";
import type { own, team, views } from "@repo/staff/contract";
import type { transcripts } from "@repo/transcripts/contract";
import type { visits } from "@repo/visits/contract";

/** What the package `pakshi` asks for, on behalf of a visitor or of the business. */
export type SiteCall =
  | SiteOperationsOf<
      | typeof access
      | typeof accounts
      | typeof catalogue
      | typeof couriers
      | typeof data
      | typeof drafts
      | typeof email
      | typeof events
      | typeof forms
      | typeof invoices
      | typeof limits
      | typeof menus
      | typeof orders
      | typeof payments
      | typeof search
      | typeof waysToPay
      | typeof visits
      | typeof deliverySettings
      | typeof salesReports
      | typeof pricing
      | typeof stock
      | typeof taxes
    >
  | CallsOf<typeof ShopCalls>;

/** What Studio asks for. */
export type StaffCall =
  | StaffOperationsOf<
      | typeof access
      | typeof accounts
      | typeof catalogue
      | typeof couriers
      | typeof groups
      | typeof email
      | typeof files
      | typeof invoices
      | typeof money
      | typeof orders
      | typeof own
      | typeof search
      | typeof waysToPay
      | typeof taxes
      | typeof deliverySettings
      | typeof salesReports
      | typeof pricing
      | typeof stock
      | typeof team
      | typeof transcripts
      | typeof views
      | typeof visits
    >
  | DataStaffCall
  | CallsOf<typeof ShopStaffCalls>;
