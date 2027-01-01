import {
  type FieldDefinition,
  type Fields,
  type Handlers,
  isPrivate,
  permissionOn,
} from "@repo/definition";
import { ownerOf } from "@repo/definition/wire";
import { changeWithin } from "@repo/fields";
import { permissionsOf } from "@repo/module/contract";
import { Call, mayWork, Refusal, seesAmounts, type Staff } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { DataInput } from "../contract/index.ts";
import { Collections } from "../schema/collections.ts";
import { type Collection, forStaffOf, isForStaff, storedValue } from "../schema/layout.ts";
import type { Reference } from "../titles/references.ts";
import { listIn } from "./list.ts";
import { visible } from "./rows.ts";
import { type RecordAccess, staffSelection, versionOf } from "./scope.ts";

export interface AudienceReader {
  readonly staff: Staff;
  readonly audience: NonNullable<Handlers["audiences"]>[number];
  readonly references: readonly Reference[];
}

export const isPublicInput = (field: FieldDefinition) =>
  isForStaff(field) && field.kind !== "privateLink" && !isPrivate(field);

export function publicField(field: FieldDefinition): FieldDefinition | undefined {
  if (!isPublicInput(field)) return undefined;
  return changeWithin(field, publicFields);
}

const publicFields = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      const shown = publicField(field);
      return shown ? [[name, shown]] : [];
    }),
  );

export const audienceNeeds = ({ name }: Collection, audience: AudienceReader["audience"]) => [
  permissionOn(name, "read"),
  ...permissionsOf(audience.needs),
];

export function audienceAccess({ staff, audience, references }: AudienceReader): RecordAccess {
  const targets = Map.groupBy(references, ({ to }) => to);
  return (collection, alias) => {
    const { staffScope, name } = collection;
    const allowed = staffSelection(collection, alias, staff, audienceNeeds(collection, audience));
    const conditions = [visible(collection, alias), allowed.text];
    const values = [...allowed.values];
    const narrow = (field: string, to: string) => {
      const selected = targets.get(to);
      if (!selected) return;
      conditions.push(`${field} IN (SELECT value FROM json_each(?))`);
      values.push(JSON.stringify(selected.map(({ id }) => id)));
    };
    narrow(`${alias}.id`, name);
    if (staffScope) narrow(storedValue(staffScope, alias), staffScope.directory);
    return { text: conditions.join(" AND "), values };
  };
}

export function canReadAudienceSource(
  source: Collection,
  audience: AudienceReader["audience"],
  staff: Staff,
) {
  return (
    (source.definition.made === "records" || source.definition.made === "form") &&
    isForStaff(source.definition) &&
    ownerOf(source.name).extension === ownerOf(audience.name).extension &&
    (audience.kind === "custom" || source.name === audience.collection) &&
    mayWork(staff, audienceNeeds(source, audience), source.staffScope?.directory)
  );
}

export const audienceSource = Effect.fnUntraced(function* (
  name: string,
  audience: AudienceReader["audience"],
  staff: Staff,
) {
  const source = (yield* Collections.all).get(name);
  if (!source || !canReadAudienceSource(source, audience, staff))
    return yield* new Refusal({
      code: "not_allowed",
      message: "This audience cannot read that collection.",
    });
  return source;
});

export const listForAudience = Effect.fnUntraced(function* (
  request: DataInput<"data.list">,
  selection: AudienceReader,
) {
  const { audience, staff } = selection;
  const { release } = yield* Call;
  const source = yield* audienceSource(request.collection, audience, staff);
  if (
    request.withPrivate ||
    request.include.length ||
    request.orderBy.length ||
    request.latest !== undefined ||
    request.select !== undefined ||
    request.currency !== undefined ||
    request.fallback !== undefined ||
    (request.language !== null && request.language !== source.mainLanguage) ||
    (request.isAll &&
      (request.limit < 1 || request.page !== undefined || request.total !== undefined))
  )
    return yield* new Refusal({
      code: "invalid",
      message: "An audience can only read records with all({ where }).",
    });
  const version = yield* versionOf(source, false);
  const collection = forStaffOf(version, seesAmounts({ staff, release }), publicField);
  const system = new Map(collection.system);
  if (!collection.definition.owned) system.delete("accountId");
  if (collection.definition.made === "form") system.delete("paymentId");
  return yield* listIn({ ...collection, system }, request, audienceAccess(selection));
});
