import { useForm as useTanStackForm, useSelector } from "@tanstack/react-form";
import { useLayoutEffect, useState } from "react";

import { useUi } from "../app/context.ts";
import { toError } from "../app/to-error.ts";
import { useLatest } from "../app/use-latest.ts";
import { isSame } from "./is-same.ts";

type FieldName<Values> = keyof Values & string;

/** What is wrong, at a field, or at a part of one, such as "lines.2.price". */
export type Mistakes<Values> = {
  readonly [Path in FieldName<Values> | `${FieldName<Values>}.${string}`]?: string | undefined;
};

export interface Refused<Values> {
  readonly mistakes?: Mistakes<Values>;
  /** What is wrong with no field in particular. */
  readonly problem?: string;
}

interface FormOptions<Values> {
  /** What is stored now, or what something new starts with. */
  saved: Values;
  /** What can't stay empty, which can depend on what the other fields say. */
  required?: readonly FieldName<Values>[] | ((values: Values) => readonly FieldName<Values>[]);
  /** Finds what the server would refuse anyway, before anything is sent. */
  check?: (values: Values) => Mistakes<Values>;
  /** Stores everything, or says why not. It also gets only what changed. */
  save: (values: Values, changes: Partial<Values>) => Promise<Refused<Values> | void>;
}

/** What a form gives to one of its fields. */
export interface FormField<Value> {
  readonly value: Value;
  readonly onChange: (value: Value) => void;
  readonly error?: string | undefined;
  readonly isRequired?: boolean;
  /** Puts back what a colleague saved, if they changed this field while somebody typed in it. */
  readonly onTakeTheirs?: (() => void) | undefined;
}

/** A form as what is around it sees it, without the type of its values. */
export interface FormHandle {
  readonly id: string;
  readonly hasChanges: boolean;
  readonly isSaving: boolean;
  /** A field is waiting for its value, so the form can't be sent yet. */
  readonly isReceiving: boolean;
  readonly problem: string | undefined;
  /** Counts the times that mistakes were found, so that the first one gets the focus each time. */
  readonly refusals: number;
  /** Shows the mistakes, and says whether there are none. */
  readonly check: () => boolean;
  /** Stores everything, and says whether that worked. */
  readonly send: () => Promise<boolean>;
  readonly discard: () => void;
  /** Starts over with what is stored, for a dialog that somebody opens again. */
  readonly reset: () => void;
}

export interface Form<Values> extends FormHandle {
  readonly values: Values;
  readonly field: <Name extends FieldName<Values>>(name: Name) => FormField<Values[Name]>;
  readonly change: <Name extends FieldName<Values>>(name: Name, value: Values[Name]) => void;
  /**
   * Takes these values for saved, such as those of an earlier try whose answer got lost. What somebody
   * typed since stays, and still has to be saved.
   */
  readonly accept: (values: Values) => void;
  /** The mistake at a part of a field, such as `lines.2.price`. */
  readonly mistakeAt: (path: `${FieldName<Values>}.${string}`) => string | undefined;
}

interface Draft<Values> {
  readonly edits: Partial<Values>;
  /** What was stored when somebody began to change each field. */
  readonly before: Partial<Values>;
  /** An accepted save counts as stored until the page refreshes. */
  readonly sent?: { readonly values: Values; readonly over: Values } | undefined;
  /** Edits that may already be stored, even though the reply was lost. */
  readonly unconfirmed?: Partial<Values>;
}

const isEmpty = <Value>(value: Value) =>
  value === null ||
  value === undefined ||
  (Array.isArray(value) ? value.length === 0 : String(value).trim() === "");

function pick<Values extends object>(from: Values, keep: (name: FieldName<Values>) => boolean) {
  const picked: Partial<Values> = {};
  for (const name in from) if (keep(name)) picked[name] = from[name];
  return picked;
}

/** Without the ones that are undefined, which a check gives for a field that is right. */
const listMistakes = <Values>(mistakes: Mistakes<Values> = {}) =>
  Object.entries<string | undefined>(mistakes).flatMap(([path, text]) =>
    text === undefined ? [] : [[path, text] as const],
  );

const headOf = (path: string) => path.split(".")[0] ?? path;

/**
 * The state of a form. It keeps only what somebody changed, so when a colleague saves meanwhile,
 * the fields that nobody touched here show what they saved.
 */
export function useForm<Values extends object>({
  saved,
  required: needed = [],
  check,
  save,
}: FormOptions<Values>): Form<Values> {
  const { texts, explain } = useUi();
  const empty: Draft<Values> = { edits: {}, before: {} };
  const draft = useTanStackForm({
    defaultValues: empty,
    // The page checks every section up front. A later section must send that exact snapshot.
    onSubmit: ({ meta }: { meta: () => Promise<void> }) => meta(),
  });
  const { edits, before, sent, unconfirmed } = useSelector(draft.store, (state) => state.values);
  const isSaving = useSelector(draft.store, (state) => state.isSubmitting);
  const [refused, setRefused] = useState<Refused<Values> & { count: number }>({ count: 0 });
  const accepted = sent && isSame(sent.over, saved) ? sent : undefined;
  const stored = accepted?.values ?? saved;
  const values: Values = { ...stored, ...edits };
  const latest = useLatest(stored);
  const currentValues = (): Values => ({ ...latest.read(), ...draft.state.values.edits });
  const required = typeof needed === "function" ? needed(values) : needed;
  const editCount = Object.keys(edits).length;
  const changes = pick(edits, (name) => {
    if (!isSame(edits[name], stored[name])) return true;
    if (!unconfirmed || !(name in unconfirmed)) return false;
    // An undo still needs saving until the page shows a newer value for this field.
    return isSame(before[name], stored[name]) && !isSame(unconfirmed[name], edits[name]);
  });

  // Until the save settles, even the old value can be a new edit.
  useLayoutEffect(() => {
    if (!isSaving && (sent !== accepted || editCount !== Object.keys(changes).length)) {
      const pending = unconfirmed && pick(unconfirmed, (name) => name in changes);
      draft.reset(
        { edits: changes, before, sent: accepted, unconfirmed: pending },
        { keepDefaultValues: true },
      );
    }
  }, [draft, changes, before, sent, accepted, editCount, isSaving, unconfirmed]);

  const findMistakes = () =>
    new Map([
      ...listMistakes(check?.(values)),
      ...required
        .filter((name) => isEmpty(values[name]))
        .map((name) => [name, texts.form.missing] as const),
    ]);
  // Nobody hears about a mistake before they try to save, and from then on at every key.
  const mistakes = new Map([
    ...listMistakes(refused.mistakes),
    ...(refused.count ? findMistakes() : []),
  ]);
  // A field that this form doesn't show can't say what is wrong with it.
  const elsewhere = [...mistakes].flatMap(([path, text]) => (headOf(path) in values ? [] : [text]));

  function change<Name extends FieldName<Values>>(name: Name, value: Values[Name]) {
    if (!(name in edits)) {
      draft.setFieldValue("before", (now) => ({ ...now, [name]: stored[name] }));
    }
    draft.setFieldValue("edits", (now) => ({ ...now, [name]: value }));
    setRefused((now) => ({
      count: now.count,
      mistakes: pick(now.mistakes ?? {}, (path) => headOf(path) !== name),
    }));
  }

  function refuse(why: Refused<Values>) {
    const current = currentValues();
    const corrected = pick(values, (name) => !isSame(values[name], current[name]));
    setRefused((now) => ({
      count: now.count + 1,
      problem: why.problem,
      mistakes: pick(why.mistakes ?? {}, (path) => !(headOf(path) in corrected)),
    }));
  }

  function reset(next: Draft<Values>) {
    draft.reset(next, { keepDefaultValues: true });
    setRefused({ count: 0 });
  }

  function accept(values: Values, sent?: Draft<Values>["sent"]) {
    const now = draft.state.values.edits;
    reset({ edits: pick(now, (name) => !isSame(now[name], values[name])), before: values, sent });
  }

  return {
    id: draft.formId,
    values,
    change,
    accept: (earlier) => accept(earlier),
    hasChanges: editCount > 0,
    isSaving,
    isReceiving: false,
    problem: [refused.problem, ...elsewhere].filter(Boolean).join(" ") || undefined,
    refusals: refused.count,
    mistakeAt: (path) => mistakes.get(path),
    field: (name) => ({
      value: values[name],
      onChange: (value) => change(name, value),
      error: mistakes.get(name),
      isRequired: required.includes(name),
      onTakeTheirs:
        name in changes && !isSame(before[name], stored[name])
          ? () => change(name, stored[name])
          : undefined,
    }),
    check() {
      if (!findMistakes().size) return true;
      refuse({});
      return false;
    },
    async send() {
      const current = currentValues();
      const pending = pick(current, (name) => name in changes);
      draft.setFieldValue("edits", (now) => ({ ...pending, ...now }));
      let savedSuccessfully = false;
      await draft.handleSubmit(async () => {
        try {
          const why = await save(values, changes);
          if (why) return refuse(why);
        } catch (thrown) {
          draft.setFieldValue("unconfirmed", (now) => ({ ...changes, ...now }));
          return refuse({ problem: explain(toError(thrown)) });
        }
        accept(values, { values, over: saved });
        savedSuccessfully = true;
      });
      return savedSuccessfully;
    },
    discard: () => reset({ ...empty, sent: accepted }),
    reset: () => reset(empty),
  };
}
