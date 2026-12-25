import { Combobox } from "@base-ui/react/combobox";
import { Plus, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { useExplain } from "../errors.ts";
import { Button } from "./button.tsx";
import { optionClass, popupClass } from "./menu.tsx";

/** Waits until typing pauses, so that a search doesn't run for every letter. */
export function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

interface Choice {
  readonly id: string;
  readonly title: string;
}

interface PickerProps {
  label: string;
  /** What the button does, such as "Choose". */
  action: string;
  items: readonly Choice[];
  error: Error | null;
  busy: boolean;
  search: string;
  onSearch: (text: string) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPick: (choice: Choice) => void;
}

/** A button that opens a list with a search. The caller finds the items. */
export function Picker({
  label,
  action,
  items,
  error,
  busy,
  search,
  onSearch,
  open,
  onOpen,
  onPick,
}: PickerProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  return (
    <Combobox.Root<Choice>
      items={items}
      filter={null}
      value={null}
      open={open}
      onOpenChange={onOpen}
      inputValue={search}
      onInputValueChange={onSearch}
      itemToStringLabel={({ title }) => title}
      isItemEqualToValue={(one, other) => one.id === other.id}
      onValueChange={(choice) => {
        if (!choice) return;
        onPick(choice);
        onSearch("");
      }}
    >
      <Combobox.Trigger
        render={<Button icon={<Plus aria-hidden />} />}
        aria-label={`${action}: ${label}`}
      >
        {action}
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-50 outline-none"
        >
          <Combobox.Popup
            aria-busy={busy}
            className={`${popupClass} w-88 max-w-(--available-width) overflow-hidden`}
          >
            <div className="border-line relative border-b">
              <Search
                aria-hidden
                className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3.5 my-auto size-4"
              />
              <Combobox.Input
                aria-label={t("common.searchIn", { what: label })}
                placeholder={t("common.search")}
                className="placeholder:text-muted-foreground h-11 w-full bg-transparent pr-3 pl-10 text-base outline-none"
              />
            </div>
            <Combobox.Status className="text-muted-foreground px-3.5 not-empty:py-3">
              {error ? explain(error) : null}
            </Combobox.Status>
            <Combobox.Empty className="text-muted-foreground px-3.5 not-empty:py-3">
              {error || busy ? null : t("common.nothingFound")}
            </Combobox.Empty>
            <Combobox.List className="max-h-[min(18rem,var(--available-height))] overflow-y-auto overscroll-contain p-1.5 data-empty:hidden">
              {(choice: Choice) => (
                <Combobox.Item key={choice.id} value={choice} className={optionClass}>
                  {choice.title || t("common.untitled")}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
