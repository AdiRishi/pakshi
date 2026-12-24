import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { IconButton } from "../components/button.tsx";
import { Picker, useSettled } from "../components/picker.tsx";
import type { ReferenceFieldProps } from "../content/scope.ts";
import { usePage } from "./data.ts";
import { titlesQuery, useTitles } from "./titles.ts";

/** Chooses records or published entries by their titles. */
export function PageReference({ label, input, onChange }: ReferenceFieldProps) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const search = useSettled(text.trim());
  const page = usePage();
  const { many = false, collection } = input.field;
  const ids = input.value;
  const { titles, pending } = useTitles(page, [{ collection, ids }]);
  const found = useQuery({
    ...titlesQuery(page, { collection, search }),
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
