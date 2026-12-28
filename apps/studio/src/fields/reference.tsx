import { selectedValues } from "@repo/definition";
import {
  Button,
  GroupField,
  PickField,
  SortableList,
  type Found,
  type SearchFound,
} from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useState } from "react";

import { useWords } from "../i18n/words.ts";
import { searchPeople, useChoices } from "../lists/filters.ts";
import { useCollection } from "../shell/site.ts";
import { useTitleOf } from "./describe.ts";
import { useOwn, type EditProps } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { readText, readTexts } from "./values.ts";
import { words } from "./words.ts";

/** Chooses one or several entries of another collection by their titles, and keeps their IDs. */
export function ReferenceField({ value, onChange, ...props }: EditProps<"reference">) {
  const { to, many = false, max = Infinity } = props.field;
  const text = useWords(words);
  const { titles, area, language } = useEditing();
  const source = useCollection(to);
  const titleOf = useTitleOf();
  const own = useOwn(props);
  const search = useSearch(to);
  const [picked, setPicked] = useState<readonly Found[]>([]);
  const one = readText(value);
  const ids = many ? readTexts(value) : one ? [one] : [];
  const chosen = ids.map(
    (id): Found =>
      picked.find((found) => found.value === id) ?? {
        value: id,
        label: titleOf(titles, to, id),
      },
  );
  const keep = (found: Found) => setPicked((now) => [...now, found]);

  const shared = area === "content" &&
    source &&
    (source.made === "content" || source.made === "single") &&
    chosen.length > 0 && (
      <div className="text-muted-foreground grid gap-1 text-sm">
        <p>{text.sharedContent}</p>
        {chosen.map(({ value, label }) => (
          <Link
            key={value}
            to="/content/$collection/$id"
            params={{ collection: to, id: value }}
            search={{ language }}
            className="text-ink underline underline-offset-4"
          >
            {text.openShared(label)}
          </Link>
        ))}
      </div>
    );

  if (!many) {
    return (
      <>
        <PickField
          {...own}
          search={search}
          value={chosen[0] ?? null}
          onChange={(found) => {
            if (found) keep(found);
            onChange(found?.value ?? null);
          }}
        />
        {shared}
      </>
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
                onAction={() =>
                  onChange((now) => {
                    const remaining = readTexts(now).filter((other) => other !== id);
                    return selectedValues(props.field, remaining);
                  })
                }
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
      {shared}
    </GroupField>
  );
}

function useSearch(to: string): SearchFound {
  const { collection, area } = useEditing();
  const choices = useChoices(collection, area);
  // A field that names a person chooses among the people with an account.
  return to === "accounts" ? searchPeople : choices(to);
}
