import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { IconButton } from "../components/button.tsx";
import { Picker, useSettled } from "../components/picker.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { titleIn } from "./describe.ts";
import { useFrame, type EditProps } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { Group } from "./group.tsx";
import { readText, readTexts } from "./values.ts";

/** Chooses one or several entries of another collection by their titles. */
export function ReferenceField(props: EditProps<"reference">) {
  const { field, value, onChange } = props;
  const { t } = useTranslation();
  const { titles, readOnly } = useEditing();
  const frame = useFrame(props);
  const { many = false, max = Infinity } = field;
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(new Map());
  const one = readText(value);
  const ids = many ? readTexts(value) : one ? [one] : [];
  const titleOf = (id: string) =>
    (picked.get(id) ?? titleIn(titles, field.to, id)) || t("common.untitled");
  const save = (next: readonly string[]) => onChange(many ? next : (next[0] ?? null));

  return (
    <Group {...frame}>
      <SortableList
        items={ids.map((id) => ({ id }))}
        nameOf={({ id }) => titleOf(id)}
        disabled={readOnly || !many}
        onChange={(next) => save(next.map(({ id }) => id))}
      >
        {({ id }) => (
          <SortableRow
            key={id}
            id={id}
            name={titleOf(id)}
            disabled={readOnly || !many}
            summary={<span className="min-w-0 truncate">{titleOf(id)}</span>}
            action={
              !readOnly && (
                <IconButton
                  label={t("fields.takeOut", { item: titleOf(id) })}
                  onClick={() => save(ids.filter((other) => other !== id))}
                >
                  <X aria-hidden />
                </IconButton>
              )
            }
          />
        )}
      </SortableList>
      {!readOnly && !(many && ids.length >= max) && (
        <div className={ids.length ? "mt-2" : undefined}>
          <Choose
            label={frame.label}
            to={field.to}
            action={t(many ? "fields.add" : ids.length ? "fields.chooseOther" : "fields.pick")}
            chosen={ids}
            onPick={({ id, title }) => {
              setPicked(new Map([...picked, [id, title]]));
              save(many ? [...ids, id] : [id]);
            }}
          />
        </div>
      )}
    </Group>
  );
}

interface ChooseProps {
  label: string;
  to: string;
  action: string;
  chosen: readonly string[];
  onPick: (choice: { id: string; title: string }) => void;
}

function Choose({ label, to, action, chosen, onPick }: ChooseProps) {
  const { collection, area, language } = useEditing();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const search = useSettled(text.trim()) || null;
  const input = { collection, to, language, search };
  const { data, error, isFetching } = useQuery({
    queryKey: [`${area}.choices`, input],
    queryFn: () =>
      area === "accounts"
        ? api.call("entries.find", { collection: to, search })
        : api.call(`${area}.choices`, input),
    placeholderData: keepPreviousData,
    enabled: open,
  });
  return (
    <Picker
      label={label}
      action={action}
      items={(data ?? []).filter(({ id }) => !chosen.includes(id))}
      error={error}
      busy={isFetching}
      search={text}
      onSearch={setText}
      open={open}
      onOpen={setOpen}
      onPick={onPick}
    />
  );
}
