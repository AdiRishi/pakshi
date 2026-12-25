import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Picker } from "../components/picker.tsx";
import { Group } from "../fields/group.tsx";

export interface Chosen {
  readonly id: string;
  readonly title: string;
}

interface ChooseOneProps {
  label: string;
  chosen: Chosen | undefined;
  onChoose: (chosen: Chosen) => void;
  /** What fits a search, or the newest. */
  options: {
    readonly data: readonly Chosen[] | undefined;
    readonly error: Error | null;
    readonly isFetching: boolean;
  };
  search: string;
  onSearch: (text: string) => void;
  error?: string | undefined;
}

/** Finds one of many by its name. */
export function ChooseOne({
  label,
  chosen,
  onChoose,
  options,
  search,
  onSearch,
  error,
}: ChooseOneProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Group label={label} error={error}>
      <div className="flex flex-wrap items-center gap-3">
        {chosen && (
          <span className="font-medium wrap-anywhere">{chosen.title || t("fields.untitled")}</span>
        )}
        <Picker
          label={label}
          action={t(chosen ? "fields.chooseOther" : "fields.pick")}
          items={options.data ?? []}
          error={options.error}
          busy={options.isFetching}
          search={search}
          onSearch={onSearch}
          open={open}
          onOpen={setOpen}
          onPick={onChoose}
        />
      </div>
    </Group>
  );
}
