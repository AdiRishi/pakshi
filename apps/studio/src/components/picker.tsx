import { Combobox } from "@base-ui/react/combobox";
import { Search } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../api.ts";
import { Button } from "./button.tsx";

/** Waits until typing pauses, so that a search does not run for every letter. */
export function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), 200);
    return () => clearTimeout(timer);
  }, [text]);
  return settled;
}

interface PickerProps<Item extends { id: string }> {
  label: string;
  /** What the button does, such as "Choose an entry". */
  action: string;
  items: readonly Item[];
  titleOf: (item: Item) => string;
  error: Error | null | undefined;
  busy: boolean;
  text: string;
  onText: (text: string) => void;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPick: (id: string) => void;
  children: (item: Item) => ReactNode;
}

/** A button that opens a searchable list. The caller finds the items. */
export function Picker<Item extends { id: string }>({
  label,
  action,
  items,
  titleOf,
  error,
  busy,
  text,
  onText,
  open,
  onOpen,
  onPick,
  children,
}: PickerProps<Item>) {
  const { t } = useTranslation();
  return (
    <Combobox.Root<Item>
      items={items}
      filter={null}
      value={null}
      open={open}
      onOpenChange={onOpen}
      inputValue={text}
      onInputValueChange={onText}
      itemToStringLabel={titleOf}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(item) => {
        if (!item) return;
        onPick(item.id);
        onText("");
      }}
    >
      <div className="mt-1">
        <Combobox.Trigger render={<Button />} aria-label={`${label}, ${action}`}>
          {action}
        </Combobox.Trigger>
      </div>
      <Combobox.Portal>
        <Combobox.Positioner
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="z-40 outline-none"
        >
          <Combobox.Popup
            aria-busy={busy}
            className="text-ink shadow-pop w-88 max-w-(--available-width) origin-(--transform-origin) overflow-hidden rounded-xl bg-white transition duration-150 ease-out outline-none data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0"
          >
            <div className="border-line relative border-b">
              <Search
                aria-hidden
                className="text-muted pointer-events-none absolute inset-y-0 left-3.5 my-auto size-4"
              />
              <Combobox.Input
                aria-label={t("content.searchReference", { field: label })}
                placeholder={t("content.search")}
                className="placeholder:text-muted h-11 w-full bg-white pr-3 pl-10 text-base outline-none lg:text-sm"
              />
            </div>
            <Combobox.Status className="text-muted px-3.5 not-empty:py-3">
              {error ? describeError(t, error) : null}
            </Combobox.Status>
            <Combobox.Empty className="text-muted px-3.5 not-empty:py-3">
              {error || busy ? null : t("content.emptySearch")}
            </Combobox.Empty>
            <Combobox.List className="max-h-[min(18rem,var(--available-height))] overflow-y-auto overscroll-contain p-1.5 data-empty:hidden">
              {(item: Item) => (
                <Combobox.Item
                  key={item.id}
                  value={item}
                  className="data-highlighted:bg-mist flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-2.5 py-1.5 outline-none select-none lg:min-h-9"
                >
                  {children(item)}
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}
