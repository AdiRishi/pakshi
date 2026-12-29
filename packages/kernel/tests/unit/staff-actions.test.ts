import { connect, defineModule } from "@repo/module/added";
import { contract, operation } from "@repo/module/contract";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { adopt } from "../../src/index.ts";

it.each([
  { staff: { can: "any staff" } },
  { staff: { can: "people.edit" } },
  { staff: { can: "other-school.collect" } },
  { staff: { can: "kiln-equipment.collect" }, business: true },
  { staff: { can: "kiln-equipment.collect" }, visitor: true },
] as const)("rejects an installed staff action with access outside its own grant, %j", (who) => {
  const contractOfEquipment = contract("kiln-equipment", {
    operations: {
      collect: operation({
        says: "Records a handover.",
        who,
        input: { reference: Schema.String },
        output: Schema.Void,
      }),
    },
  });
  const equipment = defineModule(contractOfEquipment, {
    migrations: [],
    handlers: { collect: () => Effect.void },
  });
  const { fault, modules } = adopt(connect([equipment]), []);
  expect(fault).toContain("kiln-equipment.collect");
  expect(modules).toEqual([]);
});
