import {
  Button,
  GroupField,
  PickField,
  SortableList,
  type Found,
  type SearchFound,
} from "@repo/ui";
import { X } from "lucide-react";
import { useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { searchPeople, useChoices } from "../lists/filters.ts";
import { titleIn } from "./describe.ts";
import { useOwn, type EditProps } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { readText, readTexts } from "./values.ts";
import { words } from "./words.ts";

/** Chooses one or several entries of another collection by their titles, and keeps their IDs. */
export function ReferenceField({ value, onChange, ...props }: EditProps<"reference">) {
  const { to, many = false, max = Infinity } = props.field;
  const text = useWords(words);
  const { titles } = useEditing();
  const own = useOwn(props);
  const search = useSearch(to);
  const [picked, setPicked] = useState<readonly Found[]>([]);
  const one = readText(value);
  const ids = many ? readTexts(value) : one ? [one] : [];
  const chosen = ids.map(
    (id): Found =>
      picked.find((found) => found.value === id) ?? {
        value: id,
        label: titleIn(titles, to, id) || text.untitled,
      },
  );
  const keep = (found: Found) => setPicked((now) => [...now, found]);

  if (!many) {
    return (
      <PickField
        {...own}
        search={search}
        value={chosen[0] ?? null}
        onChange={(found) => {
          if (found) keep(found);
          onChange(found?.value ?? null);
        }}
      />
    );
  }
  return (
    <GroupField {...own}>
      {chosen.length > 0 && (
        <SortableList
          label={own.label}
          items={chosen}
          valueOf={(found) => found.value}
          labelOf={({ label }) => label}
          onOrder={(found) => onChange(found.map((next) => next.value))}
        >
          {({ value: id, label }) => (
            <span className="flex items-center justify-between gap-2">
              {label}
              <Button
                variant="quiet"
                isIconOnly
                label={text.removeOne(label)}
                icon={<X aria-hidden />}
                onAction={() => onChange((now) => readTexts(now).filter((other) => other !== id))}
              />
            </span>
          )}
        </SortableList>
      )}
      {ids.length < max && (
        <PickField
          // Starts over for the next one.
          key={ids.length}
          label={`${own.label}: ${text.add}`}
          isLabelHidden
          placeholder={text.add}
          search={search}
          value={null}
          onChange={(found) => {
            if (!found || ids.includes(found.value)) return;
            keep(found);
            onChange((now) => [...readTexts(now), found.value]);
          }}
        />
      )}
    </GroupField>
  );
}

function useSearch(to: string): SearchFound {
  const { collection, area } = useEditing();
  const choices = useChoices(collection, area === "content" ? "content" : "records");
  // A field that names a person chooses among the people with an account.
  if (to === "accounts") return searchPeople;
  if (area !== "accounts") return choices(to);
  return async (text, options) => {
    const found = await api.call(
      "entries.find",
      { collection: to, search: text.trim() || null },
      options,
    );
    return { items: found.map(({ id, title }) => ({ value: id, label: title })), hasMore: false };
  };
}
