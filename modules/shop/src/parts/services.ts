import type { Accounts, CurrentAccount } from "@repo/accounts";
import type { Collections } from "@repo/data";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import type { Database, Events, Jobs, Settings } from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";

import type { Couriers } from "../couriers/service.ts";

/** What the shop's calls and jobs can use. */
export type Services =
  | PaymentsServices
  | Collections
  | Couriers
  | Files
  | Accounts
  | CurrentAccount
  | Database
  | Email
  | Events
  | Jobs
  | Settings;
