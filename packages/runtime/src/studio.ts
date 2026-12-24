import {
  validateValues,
  withDefaults,
  type Fields,
  type Problems,
  type Values,
} from "@repo/fields";
import type { Filled, Label, When } from "@repo/fields/site";
import {
  ActionInput,
  ActionResult,
  CreateInput,
  DeleteInput,
  DeleteResult,
  ExportQuery,
  PageQuery,
  RowPage,
  SaveResult,
  Titles,
  TitlesQuery,
  UpdateInput,
} from "@repo/studio-contract";
import type * as Studio from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";

import { exportRows } from "./export.js";
import { decodeQuery, InvalidInput } from "./input.js";
import type { InvocationServices } from "./invocation.js";
import {
  staffOperation,
  staffRequest,
  type Allowed,
  type Named,
  type StaffOperation,
  type StaffRequest,
} from "./operation.js";

type Work<A> = Effect.Effect<A, Error, InvocationServices>;
type Run<Input, Output> = (input: Input) => Work<Output>;

/** A handler, or one that needs another permission than its page. */
type Guarded<Permission extends string, Input, Output> =
  | Run<Input, Output>
  | { readonly permission?: Allowed<Permission>; readonly run: Run<Input, Output> };

interface Shown<Permission extends string> {
  readonly label: Label;
  readonly icon?: Studio.Icon;
  /** Who sees it. A member needs any one of several. */
  readonly permission: Allowed<Permission>;
  /** A count beside the name, such as unread requests. It runs every minute for each member. */
  readonly badge?: Work<number>;
}

interface ActionCall<Input extends Fields> {
  /** The same when staff repeat a run whose reply was lost. */
  readonly key: string;
  readonly input: Filled<Input>;
}

type ActionDefinition<Input extends Fields> = {
  readonly label: Label;
  /** What staff read before they agree, such as "This signs them out everywhere." */
  readonly confirm?: Label;
  /** What staff fill in before the action runs. */
  readonly input?: Input;
} & (
  | {
      readonly record?: true;
      /**
       * Offers the action only for rows that match, as in `{ status: "waiting" }`. This only
       * decides what Studio shows, so `run` still has to refuse the others.
       */
      readonly when?: When;
      readonly run: Run<
        ActionCall<Input> & { readonly id: string; readonly version: string | undefined },
        Studio.ActionResult
      >;
    }
  /** Starts from the page instead of a row, as when it adds something. */
  | { readonly record: false; readonly run: Run<ActionCall<Input>, Studio.ActionResult> }
);

export interface PageAction<Permission extends string = string> {
  readonly label: Label;
  readonly confirm?: Label;
  readonly record: boolean;
  readonly when?: When;
  readonly input: Fields;
  /** The page's own unless the action sets another. */
  readonly permission?: Allowed<Permission>;
  readonly run: Run<Studio.ActionInput, Studio.ActionResult>;
}

type ListQuery = Studio.PageQuery & Required<Pick<Studio.PageQuery, "limit">>;

export interface PageDefinition<
  F extends Fields,
  Permission extends string,
> extends Shown<Permission> {
  readonly fields: F;
  /** Fields that `list` can filter by. None unless you name them. */
  readonly filters?: readonly ((keyof F & string) | "id" | "createdAt" | "updatedAt")[];
  /** Fields that `list` can follow. None unless you name them. */
  readonly sorts?: readonly ((keyof F & string) | "createdAt" | "updatedAt")[];
  /** The order of the list until staff choose another. Name one of `sorts`. */
  readonly orderBy?: Studio.PageEntry["orderBy"];
  /**
   * Returns at most `limit` rows and where to read on. Undeclared fields stay behind. Studio also
   * reads it from start to end for a CSV file, with a `limit` of up to 250.
   */
  readonly list: Run<ListQuery, Studio.RowPage>;
  /** Names the rows that reference fields point at. A page without such fields needs none. */
  readonly titles?: Run<Studio.TitlesQuery, readonly Studio.Title[]>;
  readonly create?: Guarded<
    Permission,
    { readonly key: string; readonly values: Filled<F> },
    Studio.SaveResult
  >;
  /** `changes` holds what staff changed. A cleared field is `null`. */
  readonly update?: Guarded<Permission, Studio.UpdateInput, Studio.SaveResult>;
  /** Studio always asks first and names the row. `confirm` adds what else happens. */
  readonly delete?: Guarded<Permission, Studio.DeleteInput, Studio.DeleteResult> & {
    readonly confirm?: Label;
  };
  /** What an empty list says, unless a filter emptied it. */
  readonly empty?: Label;
  readonly actions?: Readonly<Record<string, PageAction<Permission>>>;
}

export interface StudioScreen<Permission extends string = string> extends Shown<Permission> {
  readonly type: "screen";
  readonly address: string;
}

export interface StudioPage<Permission extends string = string> extends Shown<Permission> {
  readonly type: "page";
  readonly name: string;
  readonly fields: Fields;
  readonly filters: readonly string[];
  readonly sorts: readonly string[];
  readonly orderBy?: Studio.PageEntry["orderBy"];
  readonly confirmDelete?: Label;
  readonly empty?: Label;
  readonly actions: readonly Studio.PageAction[];
  /** The Runtime serves each at `/api/<module>/<page>.<operation>`. */
  readonly operations: Readonly<Record<string, StaffOperation<Permission>>>;
  /** The same, for what a browser downloads. */
  readonly downloads: Readonly<Record<string, StaffRequest<Permission>>>;
}

export interface StudioGroup<Permission extends string = string> {
  readonly type: "group";
  readonly name: string;
  readonly label: Label;
  readonly icon?: Studio.Icon;
  readonly entries: readonly (StudioScreen<Permission> | StudioPage<Permission>)[];
}

/** What a module adds to Studio's navigation. */
export type StudioEntry<Permission extends string = string> =
  | StudioScreen<Permission>
  | StudioPage<Permission>
  | StudioGroup<Permission>;

/** Shows a screen that Studio ships at this address. */
export function screen<const Permission extends Allowed<string>>(
  address: `/${string}`,
  shown: Omit<Shown<string>, "permission"> & { readonly permission: Permission },
): StudioScreen<Named<Permission>>;
export function screen(address: string, shown: Shown<string>): StudioScreen {
  return { type: "screen", address, ...shown };
}

/** Puts entries under one heading. Modules that name the same group share it. */
export function group<const Permission extends string = never>(
  name: string,
  shown: Pick<StudioGroup, "label" | "icon">,
  entries: StudioGroup<Permission>["entries"],
): StudioGroup<Permission> {
  return { type: "group", name, ...shown, entries };
}

/** Lists rows by position. Each page reads the ones before it, so use it for short lists. */
export function pageByOffset(
  read: (range: { readonly limit: number; readonly offset: number }) => Work<readonly Studio.Row[]>,
): Run<ListQuery, Studio.RowPage> {
  return Effect.fnUntraced(function* ({ cursor = "0", limit }) {
    const offset = Number(cursor);
    if (!Number.isSafeInteger(offset) || offset < 0)
      return yield* new InvalidInput({ message: "This cursor belongs to another list." });
    const rows = yield* read({ limit: limit + 1, offset });
    return {
      items: rows.slice(0, limit),
      nextCursor: rows.length > limit ? String(offset + limit) : null,
    };
  });
}

const decodeExport = decodeQuery(ExportQuery);
const pageSize = 25;
const rowDetails = ["id", "version", "createdAt", "updatedAt"];

/** Leaves out whatever the page does not declare. */
function shownRow(shown: readonly string[], row: Studio.Row): Studio.Row {
  const values = shown.flatMap((name) => {
    const value = row[name];
    return value === undefined ? [] : [[name, value] as const];
  });
  return { ...Object.fromEntries(values), id: row.id };
}

const shownSave =
  (shown: readonly string[]) =>
  (result: Studio.SaveResult): Studio.SaveResult =>
    "row" in result && result.row ? { ...result, row: shownRow(shown, result.row) } : result;

function refuseUnknown(names: readonly string[], known: readonly string[], use: string) {
  const unknown = names.find((name) => !known.includes(name));
  return unknown === undefined
    ? Effect.void
    : new InvalidInput({ message: `This page cannot ${use} "${unknown}".` });
}

function invalid(errors: Problems) {
  return Object.keys(errors).length ? ({ status: "invalid", errors } as const) : null;
}

/** Checks only the fields that changed. */
function changeProblems(fields: Fields, changes: Values) {
  const changed = Object.entries(fields).filter(([name]) => Object.hasOwn(changes, name));
  return validateValues(Object.fromEntries(changed), changes, true);
}

function guard<Input, Output>(
  handler: Guarded<string, Input, Output>,
  permission: Allowed<string>,
) {
  return handler instanceof Function ? { permission, run: handler } : { permission, ...handler };
}

/** Describes a button. The Runtime checks what staff fill in against `input` before `run`. */
export function action<const Input extends Fields = {}, const Permission extends string = never>(
  definition: ActionDefinition<Input> & { readonly permission?: Allowed<Permission> },
): PageAction<Permission>;
export function action({
  permission,
  ...definition
}: ActionDefinition<Fields> & { readonly permission?: Allowed<string> }): PageAction {
  const { label, input = {}, confirm } = definition;
  return {
    label,
    ...(confirm && { confirm }),
    record: definition.record !== false,
    ...(definition.record !== false && definition.when && { when: definition.when }),
    input,
    ...(permission !== undefined && { permission }),
    run({ id, version, key, input: sent }) {
      const values = withDefaults(input, sent);
      const refused = invalid(validateValues(input, values, true));
      if (refused) return Effect.succeed(refused);
      if (definition.record === false) return definition.run({ key, input: values });
      if (id === undefined)
        return new InvalidInput({ message: "This action starts from a row. Send its ID." });
      return definition.run({ id, version, key, input: values });
    },
  };
}

/**
 * Describes a page that Studio draws, with a list, a form and buttons. The Runtime checks what
 * staff send against `fields` before it calls a handler.
 */
export function page<const F extends Fields, const Permission extends string = never>(
  name: string,
  definition: PageDefinition<F, Permission>,
): StudioPage<Permission>;
export function page(name: string, definition: PageDefinition<Fields, string>): StudioPage {
  const { permission, fields, filters = [], sorts = [], list, titles, badge } = definition;
  const { orderBy: usual } = definition;
  const writable = Object.fromEntries(
    Object.entries(fields).filter(([, field]) => !field.readOnly),
  );
  const shown = [...rowDetails, ...Object.keys(fields)];
  const create = definition.create && guard(definition.create, permission);
  const update = definition.update && guard(definition.update, permission);
  const remove = definition.delete && guard(definition.delete, permission);
  const actions = Object.entries(definition.actions ?? {});
  const read = Effect.fnUntraced(function* (query: ListQuery) {
    const { where = {}, orderBy = usual ?? {}, limit } = query;
    yield* refuseUnknown(Object.keys(where), filters, "filter by");
    yield* refuseUnknown(Object.keys(orderBy), sorts, "order by");
    const { items, nextCursor } = yield* list({ ...query, orderBy });
    if (items.length > limit)
      return yield* Effect.fail(
        new Error(
          `The list of ${name} returned ${items.length} rows. Return at most \`limit\` and a \`nextCursor\`.`,
        ),
      );
    return { items: items.map((row) => shownRow(shown, row)), nextCursor };
  });
  const operations = {
    list: staffOperation({
      permission,
      input: PageQuery,
      output: RowPage,
      run: ({ limit = pageSize, ...query }) => read({ ...query, limit }),
    }),
    ...(titles && {
      titles: staffOperation({ permission, input: TitlesQuery, output: Titles, run: titles }),
    }),
    ...(create && {
      create: staffOperation({
        permission: create.permission,
        input: CreateInput,
        output: SaveResult,
        run({ key, values: sent }) {
          const values = withDefaults(writable, sent);
          const refused = invalid(validateValues(writable, values, true));
          return refused
            ? Effect.succeed(refused)
            : Effect.map(create.run({ key, values }), shownSave(shown));
        },
      }),
    }),
    ...(update && {
      update: staffOperation({
        permission: update.permission,
        input: UpdateInput,
        output: SaveResult,
        run(input) {
          const refused = invalid(changeProblems(writable, input.changes));
          return refused
            ? Effect.succeed(refused)
            : Effect.map(update.run(input), shownSave(shown));
        },
      }),
    }),
    ...(remove && {
      delete: staffOperation({
        permission: remove.permission,
        input: DeleteInput,
        output: DeleteResult,
        run: remove.run,
      }),
    }),
    ...Object.fromEntries(
      actions.map(([action, { permission: own = permission, run }]) => [
        `run.${action}`,
        staffOperation({ permission: own, input: ActionInput, output: ActionResult, run }),
      ]),
    ),
  };

  const downloads = {
    export: staffRequest({
      permission,
      run: Effect.fnUntraced(function* (request) {
        const { language, timeZone, ...query } = yield* decodeExport(request);
        return yield* exportRows(
          {
            name,
            fields,
            list: (part) => read({ ...query, ...part }),
            ...(titles && { titles }),
          },
          { language, timeZone },
        );
      }),
    }),
  };

  const { label, icon, empty } = definition;
  const confirmDelete = definition.delete?.confirm;
  return {
    type: "page",
    name,
    label,
    ...(icon && { icon }),
    ...(badge && { badge }),
    permission,
    fields,
    filters,
    sorts,
    ...(usual && { orderBy: usual }),
    ...(empty && { empty }),
    ...(confirmDelete && { confirmDelete }),
    actions: actions.map(([action, { label, record, input, confirm, when }]) => ({
      name: action,
      label,
      record,
      input,
      ...(confirm && { confirm }),
      ...(when && { when }),
    })),
    operations,
    downloads,
  };
}
