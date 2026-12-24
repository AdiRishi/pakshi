import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { recordCollectionsQuery } from "../api.ts";
import { IconButton } from "../components/button.tsx";
import { Picker, useSettled } from "../components/picker.tsx";
import { Loading } from "../components/states.tsx";
import type { ReferenceFieldProps } from "../content/scope.ts";
import { findCollection } from "./data.ts";
import { titlesQuery, useTitles, type Target } from "./titles.ts";

/** Chooses private records or published entries by their titles. */
export function RecordReference(props: ReferenceFieldProps) {
  const { data: collections } = useQuery(recordCollectionsQuery);
  if (!collections) return <Loading rows={1} />;
  const { collection: name } = props.input.field;
  return <Chosen {...props} target={{ name, records: findCollection(collections, name) }} />;
}

function Chosen({ label, input, onChange, target }: ReferenceFieldProps & { target: Target }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const search = useSettled(text.trim());
  const { many = false } = input.field;
  const ids = input.value;
  const { titles, pending } = useTitles([{ ...target, ids }]);
  const found = useQuery({
    ...titlesQuery(target, { search }),
    enabled: open,
    placeholderData: keepPreviousData,
  });
  const set = (value: readonly string[]) =>
    onChange((current) => (current.type === "reference" ? { ...current, value } : current));
  const change = ids.length ? "content.changeReference" : "content.chooseReference";

  return (
    <div>
      <ul>
        {ids.map((id) => {
          const title = titles.get(id) ?? (pending ? "" : t("records.unavailable"));
          return (
            <li key={id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 truncate font-medium">{title}</span>
              <IconButton
                label={t("content.removeReference", { entry: title })}
                onClick={() => set(ids.filter((other) => other !== id))}
              >
                <X aria-hidden />
              </IconButton>
            </li>
          );
        })}
      </ul>
      <Picker
        label={label}
        action={t(many ? "content.addReference" : change)}
        items={(found.data ?? []).filter(({ id }) => !ids.includes(id))}
        titleOf={({ title }) => title}
        error={found.error}
        busy={found.isFetching}
        text={text}
        onText={setText}
        open={open}
        onOpen={setOpen}
        onPick={(id) => set(many ? [...ids, id] : [id])}
      >
        {({ title }) => (
          <span className="min-w-0 flex-1 truncate">{title || t("content.untitled")}</span>
        )}
      </Picker>
    </div>
  );
}
