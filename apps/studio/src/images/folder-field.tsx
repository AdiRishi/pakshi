import { Autocomplete } from "@base-ui/react/autocomplete";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { controlClass, Field } from "../components/field.tsx";
import { menuItemClass } from "../components/menu.tsx";
import { useImages } from "./data.ts";

interface FolderFieldProps {
  value: string;
  note?: string | undefined;
  disabled?: boolean;
  onChange: (folder: string) => void;
}

/** Folders exist only while an image is in them, so typing a new name is how one is made. */
export function FolderField({ value, note, disabled = false, onChange }: FolderFieldProps) {
  const { t } = useTranslation();
  const folders = useImages({}).data?.pages[0]?.folders ?? [];
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const matching = (text: string) =>
    folders.filter((folder) => folder.toLowerCase().includes(text.trim().toLowerCase()));

  /** An open list hides the rest of the dialog from screen readers, so it must offer something new. */
  function show(text: string) {
    setQuery(text);
    setOpen(matching(text).some((folder) => folder !== text.trim()));
  }

  return (
    <Field label={t("images.folder")} help={note ?? t("images.folderHelp")}>
      {(control) => (
        <Autocomplete.Root
          items={matching(query)}
          filter={null}
          value={value}
          onValueChange={(next, { reason }) => {
            onChange(next);
            if (reason === "input-change") show(next);
          }}
          open={open}
          onOpenChange={(next, { reason }) => {
            if (!next) setOpen(false);
            else if (reason !== "input-change") show("");
          }}
          disabled={disabled}
          openOnInputClick
        >
          <Autocomplete.Input
            {...control}
            autoComplete="off"
            maxLength={255}
            placeholder={t("images.noFolder")}
            className={controlClass}
          />
          <Autocomplete.Portal>
            <Autocomplete.Positioner
              align="start"
              sideOffset={6}
              collisionPadding={8}
              className="z-40 outline-none"
            >
              <Autocomplete.Popup className="text-ink shadow-pop w-(--anchor-width) rounded-xl bg-white transition duration-150 ease-out outline-none data-ending-style:opacity-0 data-starting-style:opacity-0">
                <Autocomplete.List className="max-h-[min(14rem,var(--available-height))] overflow-y-auto overscroll-contain p-1.5">
                  {(folder: string) => (
                    <Autocomplete.Item key={folder} value={folder} className={menuItemClass}>
                      <span className="truncate">{folder}</span>
                    </Autocomplete.Item>
                  )}
                </Autocomplete.List>
              </Autocomplete.Popup>
            </Autocomplete.Positioner>
          </Autocomplete.Portal>
        </Autocomplete.Root>
      )}
    </Field>
  );
}
