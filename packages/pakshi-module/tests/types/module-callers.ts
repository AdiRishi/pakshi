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
// @ts-expect-error A built-in read permission cannot authorize a module action.
operation({ ...seats, reads: false, who: staff });

const catalogue = contract("school-catalogue", {
  operations: { list: operation({ ...seats, who: staff }) },
});
export const catalogueModule = siteModule<typeof catalogue>({
  id: catalogue.id,
  package: "school-catalogue",
});

const attendance = {
  says: "Mark this student present.",
  input: { student: Schema.String },
  output: Schema.Boolean,
  who: { staff: { can: "school-register.attend" } },
} as const;
// @ts-expect-error A visitor cannot perform a staff action.
operation({ ...attendance, who: { ...attendance.who, visitor: true } });
// @ts-expect-error Business code cannot perform a staff action.
operation({ ...attendance, who: { ...attendance.who, business: true } });

const register = contract("school-register", {
  operations: {
    count: operation({ ...seats, who: visitor }),
    list: operation({ ...seats, who: staff }),
    total: operation({ ...seats, who: { ...staff, business: true } }),
    capacity: operation({ ...seats, who: { modules: true } }),
    held: operation(seats),
    markPresent: operation(attendance),
  },
});
// @ts-expect-error Only the school register can require its attendance permission.
contract("other-school", { operations: { markPresent: register.operations.markPresent } });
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
// @ts-expect-error Another module cannot mark attendance.
export const markPresent = ask(register, "markPresent", { student: "tess" });
// @ts-expect-error Only staff can request the full account.
export const privateAccount = ask(accounts, "open", { id: "tess" });

const installation = { id: register.id, package: "school-register" };
// @ts-expect-error The module must label its staff permission.
siteModule<typeof register>(installation);
const classes = siteModule<typeof register>({
  ...installation,
  permissions: { "school-register.attend": "Mark attendance" },
  studio: { register: { label: "Register", needs: "people.read" } },
});

const basics = {
  name: "Ceramics school",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {},
} as const;
defineSite({
  ...basics,
  // @ts-expect-error A site cannot claim a module's permission, even before installation.
  permissions: { "school-register.attend": "Mark attendance" },
});

const school = defineSite({
  ...basics,
  modules: { seats: classes, catalogue: catalogueModule },
  roles: {
    tutor: { label: "Tutor", can: ["people.read", "school-register.attend"] },
    // @ts-expect-error The site's alias does not name the module's permission.
    coach: { label: "Coach", can: ["seats.attend"] },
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

// @ts-expect-error Visitors cannot mark attendance.
await school.modules.seats.markPresent({ student: "tess" });
// @ts-expect-error Site business code cannot mark attendance.
await school.system.modules.seats.markPresent({ student: "tess" });

export const registerPage: ModulePage<typeof register> = {
  component({ useQuery, openModuleAction, staff }) {
    const students = useQuery("list", {});
    // @ts-expect-error The list query has no filters.
    useQuery("list", { student: "tess" });
    // @ts-expect-error The module's Studio page cannot run a visitor-only query.
    useQuery("count", {});
    // @ts-expect-error An action must pass through confirmation.
    useQuery("markPresent", { student: "tess" });
    // @ts-expect-error A read has no action.
    openModuleAction("list", {});
    // @ts-expect-error Marking attendance requires the student ID.
    openModuleAction("markPresent", { student: 42 });
    // @ts-expect-error The register does not declare this permission.
    staff.can("school-register.delete");
    if (staff.can("school-register.attend")) openModuleAction("markPresent", { student: "tess" });
    return students.data?.toFixed() ?? null;
  },
};
