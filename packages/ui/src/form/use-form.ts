import { useId, useState } from "react";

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
  /** A file is on its way into one of its fields, so it can't be sent yet. */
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
  /** The mistake at a part of a field, such as `lines.2.price`. */
  readonly mistakeAt: (path: `${FieldName<Values>}.${string}`) => string | undefined;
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
  const id = useId();
  const [edits, setEdits] = useState<Partial<Values>>({});
  // What was stored when somebody began to change a field.
  const [before, setBefore] = useState<Partial<Values>>({});
  // What was just saved counts as stored until the page has asked for it again.
  const [sent, setSent] = useState<{ readonly values: Values; readonly over: Values }>();
  const [refused, setRefused] = useState<Refused<Values>>({});
  const [refusals, setRefusals] = useState(0);
  const [isSaving, setIsSaving] = useState(false);

  // The page has asked again. If a colleague puts the old value back later, that counts too.
  const refreshed = sent && !isSame(sent.over, saved);
  if (refreshed) setSent(undefined);

  const stored = sent && !refreshed ? sent.values : saved;
  const values: Values = { ...stored, ...edits };
  const latest = useLatest(values);
  const required = typeof needed === "function" ? needed(values) : needed;
  const editCount = Object.keys(edits).length;
  const changes = pick(edits, (name) => !isSame(edits[name], stored[name]));

  // Until the save settles, even the old value can be a new edit.
  if (!isSaving && editCount !== Object.keys(changes).length) setEdits(changes);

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
    ...(refusals ? findMistakes() : []),
  ]);
  // A field that this form doesn't show can't say what is wrong with it.
  const elsewhere = [...mistakes].flatMap(([path, text]) => (headOf(path) in values ? [] : [text]));

  function change<Name extends FieldName<Values>>(name: Name, value: Values[Name]) {
    if (!(name in edits)) setBefore((now) => ({ ...now, [name]: stored[name] }));
    setEdits((now) => ({ ...now, [name]: value }));
    setRefused((now) => ({
      mistakes: pick(now.mistakes ?? {}, (path) => headOf(path) !== name),
    }));
  }

  function refuse(why: Refused<Values>) {
    const current = latest.read();
    const corrected = pick(values, (name) => !isSame(values[name], current[name]));
    setRefused({
      problem: why.problem,
      mistakes: pick(why.mistakes ?? {}, (path) => !(headOf(path) in corrected)),
    });
    setRefusals((now) => now + 1);
  }

  function discard() {
    setEdits({});
    setRefused({});
    setRefusals(0);
  }

  return {
    id,
    values,
    change,
    hasChanges: editCount > 0,
    isSaving,
    isReceiving: false,
    problem: [refused.problem, ...elsewhere].filter(Boolean).join(" ") || undefined,
    refusals,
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
      // Another section may have saved first. Keep edits made since the page took its snapshot.
      const current = latest.read();
      setEdits((now) => ({ ...pick(current, (name) => name in changes), ...now }));
      setIsSaving(true);
      try {
        const why = await save(values, changes);
        if (why) {
          refuse(why);
          return false;
        }
      } catch (thrown) {
        refuse({ problem: explain(toError(thrown)) });
        return false;
      } finally {
        setIsSaving(false);
      }
      setSent({ values, over: saved });
      // Somebody may have typed on while it was being saved.
      setEdits((now) => pick(now, (name) => !isSame(now[name], values[name])));
      setBefore(values);
      setRefused({});
      setRefusals(0);
      return true;
    },
    discard,
    reset() {
      discard();
      setSent(undefined);
    },
  };
}
