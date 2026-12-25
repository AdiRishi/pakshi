import type { StoredImage } from "@repo/definition/wire";
import clsx from "clsx";
import { ArrowLeft, ArrowRight, Image as Picture, Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { FormDialog } from "../../components/dialog.tsx";
import { TextField } from "../../components/field.tsx";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu.tsx";
import type { Item } from "../../fields/values.ts";
import { ChoosePicture } from "./choose-picture.tsx";
import { moveValue, pictureOf, renameValue, setPicture } from "./variants.ts";

interface ChoiceValueProps {
  variants: readonly Item[];
  pictures: readonly StoredImage[];
  onChange: (how: (variants: readonly Item[]) => readonly Item[]) => void;
  choice: string;
  value: string;
  isFirst: boolean;
  isLast: boolean;
  canRemove: boolean;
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
  canRemove,
  onChange,
  onRemove,
}: ChoiceValueProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<"rename" | "picture">();
  const image = pictureOf(variants, choice, value);
  const move = (by: -1 | 1) => onChange((now) => moveValue(now, choice, value, by));
  return (
    <span className="bg-accent-wash text-accent inline-flex items-center rounded-lg font-medium">
      <Menu
        trigger={
          <button
            type="button"
            className={clsx(
              "flex min-h-11 items-center gap-2 rounded-lg py-1 pl-3 lg:min-h-9",
              !canRemove && "pr-3",
            )}
          >
            {image && <img src={image.url} alt="" className="size-7 rounded object-cover" />}
            {value}
          </button>
        }
      >
        <MenuItem onClick={() => setOpen("rename")}>
          <Pencil aria-hidden />
          {t("product.rename")}
        </MenuItem>
        <MenuItem onClick={() => setOpen("picture")}>
          <Picture aria-hidden />
          {t("product.choosePicture")}
        </MenuItem>
        {!isFirst && (
          <MenuItem onClick={() => move(-1)}>
            <ArrowLeft aria-hidden />
            {t("product.moveBefore")}
          </MenuItem>
        )}
        {!isLast && (
          <MenuItem onClick={() => move(1)}>
            <ArrowRight aria-hidden />
            {t("product.moveAfter")}
          </MenuItem>
        )}
        {canRemove && (
          <>
            <MenuSeparator />
            <MenuItem onClick={onRemove}>
              <Trash2 aria-hidden />
              {t("fields.remove")}
            </MenuItem>
          </>
        )}
      </Menu>
      {canRemove && (
        <button
          type="button"
          aria-label={t("fields.takeOut", { item: value })}
          onClick={onRemove}
          className="grid size-11 place-items-center rounded-lg lg:size-9"
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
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
  const { t } = useTranslation();
  const [text, setText] = useState(value);
  return (
    <FormDialog
      title={t("product.renameTitle", { name: value })}
      description={t("product.renameHelp")}
      action={t("common.save")}
      pending={false}
      onClose={onClose}
      onSubmit={() => {
        if (text.trim()) onRename(text.trim());
        onClose();
      }}
    >
      <TextField
        label={t("listing.name")}
        value={text}
        onFocus={({ target }) => target.select()}
        onChange={({ target }) => setText(target.value)}
      />
    </FormDialog>
  );
}
