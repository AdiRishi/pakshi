import { startOf, type Fields } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { focusProblem } from "../components/dialog.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Alert } from "../components/states.tsx";
import { useExplain } from "../errors.ts";
import { applyChange } from "../fields/change.ts";
import { nameOf, type Titles } from "../fields/describe.ts";
import { FieldList } from "../fields/edit.tsx";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import type { Values } from "../fields/values.ts";
import { useSite } from "../shell/site.ts";
import { Clashes } from "./clashes.tsx";
import { clashesOf, isSame, unsaved } from "./merge.ts";

interface Saved {
  readonly values: Values;
  readonly version: string;
}

interface SavedFormProps<Row extends Saved> extends Pick<Editing, "collection" | "area"> {
  fields: Fields;
  titles: Titles;
  /** What is saved now. Missing for something new. */
  saved?: Row | undefined;
  /** What something new has already, such as the name that somebody searched for. */
  starts?: Values;
  /** Gets all values of something new, and otherwise what somebody changed. */
  save: (values: Values, version: string | undefined) => Promise<Row>;
  /** Asks again, after somebody else saved in between. */
  readAgain?: () => Promise<Row>;
  onSaved: (row: Row) => Promise<void>;
  onCancel: () => void;
  /** Something above the fields that has to be chosen too. */
  first?: { readonly isMissing: boolean; readonly show: (tried: boolean) => ReactNode };
  /** What stands between the fields and the button. */
  children?: ReactNode;
}

/** What the fields of something new have. The site itself fills in what nobody may change. */
const startingValues = (fields: Fields): Values =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) =>
      "staff" in field && field.staff === "read" ? [] : [[name, startOf(field)] as const],
    ),
  );

/** Fields that are saved when somebody says so, because others act on them at once. */
export function SavedForm<Row extends Saved>({
  fields,
  collection,
  area,
  titles,
  saved,
  starts,
  save: send,
  readAgain,
  onSaved,
  onCancel,
  first,
  children,
}: SavedFormProps<Row>) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const explain = useExplain();
  const form = useRef<HTMLFormElement>(null);
  const [base, setBase] = useState(saved);
  const [edits, setEdits] = useState<Values>({});
  const [tries, setTries] = useState(0);
  const [clash, setClash] = useState<{ theirs: Row; keys: readonly string[] }>();
  const [start] = useState(() => ({ ...startingValues(fields), ...starts }));
  const before = base?.values ?? start;
  const mine = unsaved(edits, before);
  // A file can arrive long after this page was drawn.
  const latest = useRef(before);
  useEffect(() => {
    latest.current = before;
  }, [before]);

  const save = useMutation({
    mutationFn: async (values: Values): Promise<Row | undefined> => {
      try {
        return await send(values, base?.version);
      } catch (error) {
        const isChanged = error instanceof StaffRefusal && error.code === "condition";
        if (!isChanged || !base || !readAgain) throw error;
        const theirs = await readAgain();
        const keys = clashesOf(base.values, values, theirs.values);
        setBase(theirs);
        if (keys.length) {
          setClash({ theirs, keys });
          return undefined;
        }
        return send(values, theirs.version);
      }
    },
    onSuccess: async (row) => {
      if (row) await onSaved(row);
    },
  });

  const problems = problemsOf(save.error, ({ field }) =>
    isSame(edits[field] ?? before[field], save.variables?.[field]),
  );
  const editing: Editing = {
    collection,
    area,
    language: languages[0],
    titles,
    problems: byPath(problems),
    tries,
    readOnly: false,
  };

  function showProblems() {
    flushSync(() => setTries((now) => now + 1));
    focusProblem(form.current);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (save.isPending || clash) return;
    if (base && !Object.keys(mine).length) {
      onCancel();
      return;
    }
    if (first?.isMissing) {
      showProblems();
      return;
    }
    save.mutate(base ? mine : { ...unsaved(start, {}), ...mine }, { onError: showProblems });
  }

  function choose(key: string, whose: "mine" | "theirs") {
    if (!clash) return;
    if (whose === "theirs") {
      const { [key]: _, ...rest } = edits;
      setEdits(rest);
    }
    const keys = clash.keys.filter((one) => one !== key);
    setClash(keys.length ? { ...clash, keys } : undefined);
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="grid grid-cols-1 gap-6">
      {save.error && problemsOf(save.error).length === 0 && <Alert>{explain(save.error)}</Alert>}
      {clash && (
        <Clashes
          by={null}
          clashes={clash.keys.flatMap((key) => {
            const field = fields[key];
            return field ? [{ key, field, label: nameOf(key, field) }] : [];
          })}
          mine={edits}
          theirs={clash.theirs.values}
          titles={titles}
          onChoose={choose}
        />
      )}
      {first?.show(tries > 0)}
      <EditingProvider value={editing}>
        <FieldList
          fields={fields}
          values={{ ...before, ...edits }}
          onChange={(name, change) => {
            const old = latest.current[name];
            setEdits((now) => ({
              ...now,
              [name]: applyChange(change, name in now ? now[name] : old),
            }));
          }}
        />
      </EditingProvider>
      {children}
      <div className="bg-paper border-line sticky bottom-0 z-10 flex gap-2 border-t py-3 lg:bottom-0">
        <Button
          type="submit"
          variant="primary"
          pending={save.isPending}
          disabled={clash !== undefined}
        >
          {t("common.save")}
        </Button>
        <Button variant="quiet" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
      </div>
      <LeaveGuard
        isUnsaved={() => Object.keys(mine).length > 0 && !save.isSuccess}
        warns={Object.keys(mine).length > 0}
      />
    </form>
  );
}
