import { siteModule } from "@pakshi/module";
import { contract, operation } from "@pakshi/module/contract";
import { accounts } from "@pakshi/module/contracts";
import { answerTo, ask, Refusal } from "@pakshi/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { defineSite } from "pakshi";
import type { ModulePage } from "pakshi/studio";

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
const withHooks = { operations: register.operations, hooks };
// @ts-expect-error An installed module can answer hooks but cannot raise its own.
contract("school-register", { operations: register.operations, hooks });
// @ts-expect-error Supplying the same hooks in a variable must also fail.
contract("school-register", withHooks);

const refuse = () => Effect.fail(new Refusal({ code: "condition", message: "Class full." }));
// @ts-expect-error The register cannot raise a booked hook.
answerTo(register, "booked", refuse);

export const count = ask(register, "count", {});
export const total = ask(register, "total", {});
export const capacity = ask(register, "capacity", {});
export const held = ask(register, "held", {});
export const student = ask(accounts, "get", { by: { id: "tess" } });
// @ts-expect-error The staff register cannot be read through another module.
export const list = ask(register, "list", {});
// @ts-expect-error Only staff can request the full account.
export const privateAccount = ask(accounts, "open", { id: "tess" });

const school = defineSite({
  name: "Ceramics school",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {},
  modules: {
    seats: siteModule<typeof register>({ id: register.id, package: "school-register" }),
  },
});
const available: number = await school.modules.seats.count();
const reserved: number = await school.system.modules.seats.held();
export const seatsLeft = available - reserved;
// @ts-expect-error A visitor cannot read the business count.
await school.modules.seats.held();
// @ts-expect-error Business code cannot read the staff register.
await school.system.modules.seats.list();
// @ts-expect-error Business code cannot ask for a modules-only operation.
await school.system.modules.seats.capacity();

export const registerPage: ModulePage<typeof register> = {
  component({ useQuery }) {
    const students = useQuery("list", {});
    // @ts-expect-error The module's Studio page cannot run a visitor-only query.
    useQuery("count", {});
    return students.data?.toFixed() ?? null;
  },
};
