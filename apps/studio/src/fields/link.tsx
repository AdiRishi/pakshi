import { linkedPage, linkToPage } from "@repo/definition/wire";
import { GroupField, PickField, SelectField, TextField, type Found } from "@repo/ui";
import { useState } from "react";

import { findPages, pageOfValue, valueOfPage } from "../content/find-pages.ts";
import { useWords } from "../i18n/words.ts";
import { useTitleOf, type Titles } from "./describe.ts";
import { useOwn, type EditProps } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { completeAddress } from "./links.ts";
import { readText } from "./values.ts";
import { words } from "./words.ts";

type Kind = "page" | "address";
const kindOf = (link: string): Kind => (link && !linkedPage(link) ? "address" : "page");

interface LinkChoiceProps {
  /** As it is kept, and empty while there is none. */
  link: string;
  titles: Titles;
  error?: string | undefined;
  isRequired?: boolean;
  /** Gets the link, and what somebody picked just now. */
  onChange: (link: string, picked: Found | null) => void;
}

/** Where a link leads: a page of the site, or an address that somebody types. */
export function LinkChoice({ link, titles, error, isRequired = false, onChange }: LinkChoiceProps) {
  const text = useWords(words);
  const titleOf = useTitleOf();
  const [empty, setEmpty] = useState(kindOf(link));
  const [picked, setPicked] = useState<Found | null>(null);
  const [typed, setTyped] = useState(link);
  const [other, setOther] = useState("");
  const kind = link ? kindOf(link) : empty;
  const page = linkedPage(link);
  const value = page && valueOfPage(page);
  return (
    <div className="flex flex-wrap items-start gap-3">
      <div className="min-w-56 flex-1">
        <SelectField
          label={text.tools.linkTo}
          choices={[
            { value: "page" as const, label: text.linkKinds.page },
            { value: "address" as const, label: text.linkKinds.address },
          ]}
          value={kind}
          onChange={(next) => {
            if (next === null || next === kind) return;
            // Somebody who only looks at the other one finds their choice again.
            setEmpty(next);
            setOther(link);
            setTyped(other);
            onChange(other, next === "page" ? picked : null);
          }}
        />
      </div>
      <div className="min-w-56 flex-[2]">
        {kind === "page" ? (
          <PickField
            label={text.linkPage}
            hint={text.linkPageHint}
            error={error}
            isRequired={isRequired}
            search={findPages}
            placeholder={text.findPage}
            value={
              page && value !== undefined
                ? picked?.value === value
                  ? picked
                  : { value, label: titleOf(titles, page.collection, page.id) }
                : null
            }
            onChange={(found) => {
              setPicked(found);
              onChange(found ? linkToPage(pageOfValue(found.value)) : "", found);
            }}
          />
        ) : (
          <TextField
            label={text.linkAddress}
            error={error}
            isRequired={isRequired}
            hint={text.linkHint}
            value={(completeAddress(typed) ?? typed) === link ? typed : link}
            onChange={(next) => {
              setTyped(next);
              onChange(completeAddress(next) ?? next, null);
            }}
          />
        )}
      </div>
    </div>
  );
}

export function LinkField({ value, onChange, ...props }: EditProps<"link">) {
  const { titles } = useEditing();
  return (
    <GroupField {...useOwn(props)}>
      <LinkChoice
        link={readText(value) ?? ""}
        titles={titles}
        onChange={(link) => onChange(link || null)}
      />
    </GroupField>
  );
}
