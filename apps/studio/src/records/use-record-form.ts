import { startOf, type Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { StaffRefusal } from "@repo/staff-client";
import { useForm, type Mistakes, type Refused } from "@repo/ui";
import { useEffect, useRef, useState } from "react";

import { byPath, type Problem } from "../fields/editing.ts";
import { isNeeded, type Values } from "../fields/values.ts";
import type { Collection } from "../shell/site.ts";

type ValuesForm = ReturnType<typeof useForm<Record<string, Json>>>;

export interface RecordForm extends ValuesForm {
  /** What the server refused, by the path of the field. */
  readonly problems: ReadonlyMap<string, Problem>;
  /** Whether nothing is needed yet of what the site needs. */
  readonly canWait: boolean;
  /** The value now. A file can arrive long after the page was drawn. */
  readonly readNow: (name: string) => Json | undefined;
}

export const isSetBySite = (field: Fields[string]) =>
  field.kind === "privateLink" ||
  field.kind === "slug" ||
  ("staff" in field && field.staff === "read");

/** The fields that somebody can fill in. */
export const editable = (fields: Fields): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([, field]) => !isSetBySite(field)));

/** The fields that somebody can change in a saved record. Its scope stays as it is. */
export const changeable = ({ fields, staffScope }: Pick<Collection, "fields" | "staffScope">) =>
  Object.fromEntries(Object.entries(editable(fields)).filter(([name]) => name !== staffScope));

/** What the form of something new starts with. */
export const startsOf = (fields: Fields): Values =>
  Object.fromEntries(Object.entries(fields).map(([name, field]) => [name, startOf(field)]));

interface Options {
  fields: Fields;
  saved: Values;
  /** Also needed, beside the fields of the site. */
  required?: readonly string[];
  /** Whether the fields that the site needs are needed already. They are if it is left out. */
  isWhole?: (values: Values) => boolean;
  /** Sends what somebody changed, or everything of something new. */
  send: (values: Values, changes: Values) => Promise<Refused<Record<string, Json>> | void>;
}

/** A form for fields that the site defines. What the server refuses stands at its field. */
export function useRecordForm({
  fields,
  saved,
  required = [],
  isWhole,
  send,
}: Options): RecordForm {
  const [refused, setRefused] = useState<readonly Problem[]>([]);
  const [changed, setChanged] = useState<readonly string[]>([]);
  const form = useForm<Record<string, Json>>({
    saved: Object.fromEntries(
      [...Object.keys(fields), ...required].map((name) => [name, saved[name] ?? null]),
    ),
    required: (values) => [
      ...(isWhole?.(values) === false
        ? []
        : Object.keys(fields).filter((name) => fields[name] && isNeeded(fields[name]))),
      ...required,
    ],
    save: async (values, changes) => {
      setRefused([]);
      setChanged([]);
      const sent = Object.entries(changes).flatMap(([name, value]) =>
        value === undefined ? [] : [[name, value] as const],
      );
      try {
        return await send(values, Object.fromEntries(sent));
      } catch (error) {
        if (!(error instanceof StaffRefusal)) throw error;
        const { message } = error;
        const ofFields = error.fields.flatMap((name): readonly Problem[] =>
          fields[name] ? [{ field: name, path: name, label: name, message }] : [],
        );
        const found = error.problems.length ? error.problems : ofFields;
        if (!found.length) throw error;
        setRefused(found);
        const mistakes: Mistakes<Record<string, Json>> = Object.fromEntries(
          found.map((problem) => [problem.path, problem.message]),
        );
        return { mistakes };
      }
    },
  });
  const latest = useRef(form.values);
  useEffect(() => {
    latest.current = form.values;
  }, [form.values]);

  // What somebody has changed since then is no mistake any more.
  const problems = byPath(refused.filter(({ field }) => !changed.includes(field)));
  for (const [name, field] of Object.entries(fields)) {
    const { error } = form.field(name);
    if (error === undefined || problems.has(name)) continue;
    problems.set(name, { field: name, path: name, label: field.label ?? name, message: error });
  }
  return {
    ...form,
    canWait: isWhole?.(form.values) === false,
    change(name, value) {
      setChanged((now) => [...now, name]);
      form.change(name, value);
    },
    problems,
    readNow: (name) => latest.current[name],
  };
}
