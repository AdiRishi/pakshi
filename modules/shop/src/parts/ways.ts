import type { Collections } from "@repo/data";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { defineModule, type Module } from "@repo/module/runtime";
import type { PaymentsServices } from "@repo/payments";

import { waysToPay as contract } from "../contract/staff/ways.ts";
import { saveCash, saveDeposit, showWays, waysThing } from "../staff/ways.ts";

const { operations } = defineModule(contract, {
  migrations: [],
  handlers: { get: showWays, save_cash: saveCash, save_deposit: saveDeposit },
});

/** How buyers can pay beside the page of a provider. */
export const ways: Required<
  Pick<Module<PaymentsServices | Collections | Files | Email>, "operations" | "things">
> = { operations, things: { ways_to_pay: waysThing } };
