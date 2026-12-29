import type { InputOf } from "@repo/module/contract";
import {
  Database,
  hash,
  type ReadThing,
  rowsOf,
  staffRefusal,
  type Thing,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { groups } from "../contract/index.ts";
import { forStaff } from "../texts/staff/index.ts";
import { findPerson, noAccount } from "./rows.ts";
import { accountThing } from "./thing.ts";

type Input<Name extends keyof (typeof groups)["operations"]> = InputOf<typeof groups, Name>;

const longestName = 60;

const Group = Schema.Struct({ id: Schema.String, name: Schema.String });
const readGroups = rowsOf(Schema.Struct({ ...Group.fields, people: Schema.Int }));
const readNames = rowsOf(Group);

export const listGroups = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  return yield* readGroups(sql`SELECT id, name,
      (SELECT count(*) FROM accounts_in_groups WHERE group_id = accounts_groups.id) AS people
    FROM accounts_groups ORDER BY name COLLATE NOCASE`);
});

const readMembers = rowsOf(Schema.Struct({ ...Group.fields, person: Schema.String }));

/** The groups of some people, by the ID of the person. */
export const groupsOfPeople = Effect.fnUntraced(function* (people: readonly string[]) {
  const { sql } = yield* Database;
  const rows = yield* readMembers(sql`SELECT g.id, g.name, m.account_id AS person
    FROM json_each(${JSON.stringify(people)}) wanted
      JOIN accounts_in_groups m ON m.account_id = wanted.value
      JOIN accounts_groups g ON g.id = m.group_id ORDER BY g.name COLLATE NOCASE`);
  const byPerson = Map.groupBy(rows, ({ person }) => person);
  return (person: string) => (byPerson.get(person) ?? []).map(({ id, name }) => ({ id, name }));
});

const groupById = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [group] = yield* readNames(sql`SELECT id, name FROM accounts_groups WHERE id = ${id}`);
  return group;
});

/** One that a colleague has just deleted is refused. */
const findGroup = Effect.fnUntraced(function* (id: string) {
  return (yield* groupById(id)) ?? (yield* staffRefusal("not_found", forStaff.said("group.gone")));
});

/** Two with one name would be the same to whoever chooses one. */
const cleanName = Effect.fnUntraced(function* (written: string, own: string | null) {
  const { sql } = yield* Database;
  const name = written.trim();
  const refuse = (code: "invalid" | "duplicate", says: "group.nameless" | "group.taken") =>
    staffRefusal(code, forStaff.said(says), { fields: ["name"] });
  if (!name || name.length > longestName) return yield* refuse("invalid", "group.nameless");
  const [taken] = yield* sql`SELECT 1 FROM accounts_groups
    WHERE name = ${name} COLLATE NOCASE AND id IS NOT ${own}`;
  return taken ? yield* refuse("duplicate", "group.taken") : name;
});

export const createGroup = Effect.fnUntraced(function* (
  input: Input<"create">,
  id: string = crypto.randomUUID(),
) {
  const { sql } = yield* Database;
  const name = yield* cleanName(input.name, null);
  yield* sql`INSERT INTO accounts_groups (id, name) VALUES (${id}, ${name})`;
  return { id };
});

export const renameGroup = Effect.fnUntraced(function* ({ id, name }: Input<"rename">) {
  const { sql } = yield* Database;
  yield* findGroup(id);
  yield* sql`UPDATE accounts_groups SET name = ${yield* cleanName(name, id)} WHERE id = ${id}`;
});

/** The people in it stay. */
export const deleteGroup = Effect.fnUntraced(function* ({ id }: Input<"delete">) {
  const { sql } = yield* Database;
  yield* findGroup(id);
  yield* sql`DELETE FROM accounts_groups WHERE id = ${id}`;
});

export const joinGroup = Effect.fnUntraced(function* ({ id, group }: Input<"join">) {
  const { sql } = yield* Database;
  yield* findGroup(group);
  if (!(yield* findPerson(id))) return yield* noAccount(id);
  yield* sql`INSERT INTO accounts_in_groups (group_id, account_id) VALUES (${group}, ${id})
    ON CONFLICT DO NOTHING`;
});

export const leaveGroup = Effect.fnUntraced(function* ({ id, group }: Input<"leave">) {
  const { sql } = yield* Database;
  yield* sql`DELETE FROM accounts_in_groups WHERE group_id = ${group} AND account_id = ${id}`;
});

const memberships = Effect.fnUntraced(function* ({ id, join, leave, create }: Input<"change">) {
  const current = (yield* groupsOfPeople([id]))(id);
  const byId = new Map(current.map((group) => [group.id, group.name]));
  const added = create && { id: yield* hash("group", id, create.once), name: create.name.trim() };
  const applied =
    join.every((group) => byId.has(group)) &&
    leave.every((group) => !byId.has(group)) &&
    (!added || byId.get(added.id) === added.name);
  return { current, byId, added, applied };
});

export const changeGroups = Effect.fnUntraced(function* (input: Input<"change">) {
  const { id, join, leave } = input;
  if (!(yield* findPerson(id))) return yield* noAccount(id);
  const { byId, added, applied } = yield* memberships(input);
  for (const group of leave) yield* findGroup(group);
  if (applied) return;
  if (
    join.some((group) => byId.has(group)) ||
    leave.some((group) => !byId.has(group)) ||
    (added && (yield* groupById(added.id)))
  )
    return yield* staffRefusal("condition", forStaff.said("group.changed"));

  if (added) {
    yield* createGroup(added, added.id);
    yield* joinGroup({ id, group: added.id });
  }
  for (const group of join) yield* joinGroup({ id, group });
  for (const group of leave) yield* leaveGroup({ id, group });
});

const describeGroup = ({ id, name }: typeof Group.Type): Thing => ({
  kind: "group",
  id,
  name,
  needs: "people.read",
  fields: { name: { label: forStaff.said("log.name"), value: name } },
});

const readChange = Schema.decodeUnknownOption(groups.operations.change.input);

export const membershipsThing: ReadThing<Database> = Effect.fnUntraced(function* (input, done) {
  const change = Option.getOrUndefined(readChange(input));
  if (!change) return null;
  const { current, applied, added } = yield* memberships(change);
  if (done === undefined && applied) return [];
  const person = yield* accountThing(input, done);
  if (!person) return null;
  const label = forStaff.said("log.group");
  const fields = Object.fromEntries(current.map(({ id, name }) => [id, { label, value: name }]));
  const membership = { ...person, fields };
  if (!added) return membership;
  const group =
    done === undefined
      ? null
      : { ...describeGroup(added), did: "accounts.staff.did.groups.create" };
  return [membership, group];
});

const readInput = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));

/** A group for the activity log. Somebody new gets its ID only with the answer. */
export const groupThing: ReadThing<Database> = Effect.fnUntraced(function* (input, done) {
  const asked = Option.getOrUndefined(Option.orElse(readInput(input), () => readInput(done)));
  const group = asked && (yield* groupById(asked.id));
  return group ? describeGroup(group) : null;
});

const readMember = Schema.decodeUnknownOption(
  Schema.Struct({ id: Schema.String, group: Schema.String }),
);

/** A person whom staff put into a group or take out of it. */
export const memberThing: ReadThing<Database> = Effect.fnUntraced(function* (input, done) {
  const member = Option.getOrUndefined(readMember(input));
  const person = yield* accountThing(input, done);
  if (!member || !person) return null;
  const { sql } = yield* Database;
  const [group] = yield* readNames(
    sql`SELECT id, name FROM accounts_groups WHERE id = ${member.group}`,
  );
  return { ...person, note: group?.name ?? "" };
});
