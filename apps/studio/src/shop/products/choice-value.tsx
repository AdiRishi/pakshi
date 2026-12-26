import type { StoredImage } from "@repo/definition/wire";
import { ArrowLeft, ArrowRight, Image as Picture, Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";

import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu.tsx";
import type { Item } from "../../fields/values.ts";
import { words as fieldWords } from "../../fields/words.ts";
import { useWords } from "../../i18n/words.ts";
import { ChoosePicture } from "./choose-picture.tsx";
import { words } from "./variant-words.ts";
import { moveValue, pictureOf, renameValue, setPicture } from "./variants.ts";

interface ChoiceValueProps {
  variants: readonly Item[];
  pictures: readonly StoredImage[];
  onChange: (how: (variants: readonly Item[]) => readonly Item[]) => void;
  choice: string;
  value: string;
  isFirst: boolean;
  isLast: boolean;
  onRemove: () => void;
}

/** One value as a button, with everything that can be done with it. */
export function ChoiceValue({
  choice,
  value,
  variants,
  pictures,
  isFirst,
  isLast,
  onChange,
  onRemove,
}: ChoiceValueProps) {
  const labels = useWords(words);
  const fieldText = useWords(fieldWords);
  const [open, setOpen] = useState<"rename" | "picture">();
  const image = pictureOf(variants, choice, value);
  const move = (by: -1 | 1) => onChange((now) => moveValue(now, choice, value, by));
  return (
    <span className="bg-accent-wash text-accent inline-flex items-center rounded-lg font-medium">
      <Menu
        trigger={
          <button
            type="button"
            className="flex min-h-11 items-center gap-2 rounded-lg py-1 pl-3 lg:min-h-9"
          >
            {image && <img src={image.url} alt="" className="size-7 rounded object-cover" />}
            {value}
          </button>
        }
      >
        <MenuItem onClick={() => setOpen("rename")}>
          <Pencil aria-hidden />
          {labels.rename}
        </MenuItem>
        <MenuItem onClick={() => setOpen("picture")}>
          <Picture aria-hidden />
          {labels.choosePicture}
        </MenuItem>
        {!isFirst && (
          <MenuItem onClick={() => move(-1)}>
            <ArrowLeft aria-hidden />
            {labels.moveBefore}
          </MenuItem>
        )}
        {!isLast && (
          <MenuItem onClick={() => move(1)}>
            <ArrowRight aria-hidden />
            {labels.moveAfter}
          </MenuItem>
        )}
        <MenuSeparator />
        <MenuItem onClick={onRemove}>
          <Trash2 aria-hidden />
          {fieldText.remove}
        </MenuItem>
      </Menu>
      <button
        type="button"
        aria-label={fieldText.removeOne(value)}
        onClick={onRemove}
        className="grid size-11 place-items-center rounded-lg lg:size-9"
      >
        <X aria-hidden className="size-4" />
      </button>
      {open === "rename" && (
        <Rename
          value={value}
          onRename={(next) => onChange((now) => renameValue(now, choice, value, next))}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open === "picture" && (
        <ChoosePicture
          name={value}
          pictures={pictures}
          chosen={image}
          onChoose={(next) =>
            onChange((now) => setPicture(now, choice, value, next && { $image: { ...next } }))
          }
          onClose={() => setOpen(undefined)}
        />
      )}
    </span>
  );
}

function Rename({
  value,
  onRename,
  onClose,
}: {
  value: string;
  onRename: (next: string) => void;
  onClose: () => void;
}) {
  const labels = useWords(words);
  const [text, setText] = useState(value);
  return (
    <FormDialog
      title={labels.renameTitle(value)}
      description={labels.renameHelp}
      action={labels.save}
      pending={false}
      onClose={onClose}
      onSubmit={() => {
        if (text.trim()) onRename(text.trim());
        onClose();
      }}
    >
      <TextField
        label={labels.name}
        value={text}
        onFocus={({ target }) => target.select()}
        onChange={({ target }) => setText(target.value)}
      />
    </FormDialog>
  );
}
