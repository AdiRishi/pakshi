import { contract, operation } from "@pakshi/module/contract";
import { accounts } from "@pakshi/module/contracts";
import { answerTo, ask } from "@pakshi/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const seats = {
  says: "Count the available seats.",
  input: {},
  output: Schema.Int,
  reads: true,
} as const;
const visitor = { visitor: true } as const;
const staff = { staff: { can: "people.read" } } as const;
// @ts-expect-error Modules-only operations cannot also be visitor operations.
operation({ ...seats, who: { ...visitor, modules: true } });
// @ts-expect-error Installed modules cannot grant public access.
operation({ ...seats, who: { ...visitor, public: true } });
// @ts-expect-error A Studio operation has to be a read.
operation({ ...seats, reads: false, who: staff });

const register = contract("school-register", {
  operations: {
    count: operation({ ...seats, who: visitor }),
    list: operation({ ...seats, who: staff }),
    total: operation({ ...seats, who: { ...staff, business: true } }),
    capacity: operation({ ...seats, who: { modules: true } }),
    held: operation(seats),
  },
});
const hooks = { booked: register.operations.count };
// @ts-expect-error An installed module can answer hooks but cannot raise its own.
contract("school-register", { operations: register.operations, hooks });

// @ts-expect-error The register cannot raise a booked hook.
answerTo(register, "booked", () => Effect.void);

export const count = ask(register, "count", {});
export const total = ask(register, "total", {});
export const capacity = ask(register, "capacity", {});
export const held = ask(register, "held", {});
export const student = ask(accounts, "get", { by: { id: "tess" } });
// @ts-expect-error The staff register cannot be read through another module.
export const list = ask(register, "list", {});
// @ts-expect-error Only staff can request the full account.
export const privateAccount = ask(accounts, "open", { id: "tess" });
