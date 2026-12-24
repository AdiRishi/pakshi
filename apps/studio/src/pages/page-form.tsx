import type { Fields } from "@pakshi/staff";
import { useState } from "react";

import { FieldList } from "../content/fields.tsx";
import { findProblems, readRejections, type Inputs, type Problems } from "../content/inputs.ts";
import { ScopeProvider } from "../content/scope.ts";
import { useLocale } from "../i18n/index.ts";
import { RecordReference } from "./reference-field.tsx";

export const editableFields = (fields: Fields): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([, field]) => !field.readOnly));

/** What staff have typed, with the problems found here or by the site. */
export function useRecordForm(initial: Inputs) {
  const [inputs, setInputs] = useState(initial);
  const [problems, setProblems] = useState<Problems>(new Map());
  return {
    inputs,
    problems,
    setInputs,
    reject: (errors: Readonly<Record<string, string>>) => setProblems(readRejections(errors)),
    /** Whether the values are ready to send. */
    check() {
      const found = findProblems(inputs, true);
      setProblems(found);
      return found.size === 0;
    },
  };
}

export function RecordFields({
  form: { inputs, problems, setInputs },
}: {
  form: ReturnType<typeof useRecordForm>;
}) {
  const locale = useLocale();
  return (
    <ScopeProvider
      value={{
        area: "records",
        Reference: RecordReference,
        locale,
        readOnly: false,
        problems,
        attempt: 0,
        source: undefined,
      }}
    >
      <FieldList
        inputs={inputs}
        names={Object.keys(inputs)}
        onChange={(name, amend) =>
          setInputs((current) => {
            const input = current[name];
            return input ? { ...current, [name]: amend(input) } : current;
          })
        }
      />
    </ScopeProvider>
  );
}
