import type { StoredImage } from "@repo/definition";
import {
  ArrowLeft,
  ArrowRight,
  Image as Picture,
  Palette,
  Pencil,
  Plus,
  Ruler,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../../components/button.tsx";
import { FormDialog } from "../../components/dialog.tsx";
import { controlClass, TextField } from "../../components/field.tsx";
import { Menu, MenuItem, MenuSeparator } from "../../components/menu.tsx";
import type { Item } from "../../fields/values.ts";
import { ChoosePicture } from "./choose-picture.tsx";
import {
  addValue,
  moveValue,
  pictureOf,
  removeChoice,
  removeValue,
  renameChoice,
  renameValue,
  setPicture,
  type Choice,
} from "./variants.ts";

type How = (variants: readonly Item[]) => readonly Item[];
interface ChoicesEditorProps {
  choices: readonly Choice[];
  variants: readonly Item[];
  pictures: readonly StoredImage[];
  onChange: (how: How) => void;
  onChangeWithUndo: (title: string, how: How) => void;
}

/** Sizes, colours and whatever else a buyer chooses. Each new value makes the variants with it. */
export function ChoicesEditor({ choices, onChange, ...props }: ChoicesEditorProps) {
  const { t } = useTranslation();
  /** Somebody has named these, and they have no values yet. */
  const [started, setStarted] = useState<readonly { id: string; name: string }[]>([]);
  /** It has just got its first value, and mostly more follow. */
  const [begun, setBegun] = useState<string>();
  const start = (name: string) => setStarted([...started, { id: crypto.randomUUID(), name }]);
  const names = choices.map(({ name }) => name);
  const isEmpty = !choices.length && !started.length;
  return (
    <div className="grid gap-4">
      {isEmpty && <p className="text-muted text-sm text-pretty">{t("product.choicesHelp")}</p>}
      {choices.map((choice) => (
        <OneChoice
          key={choice.name}
          {...props}
          isNew={choice.name === begun}
          choice={choice}
          onChange={onChange}
          onRename={(next) => onChange((now) => renameChoice(now, choice.name, next))}
          onRemove={() =>
            props.onChangeWithUndo(t("fields.removed", { item: choice.name }), (now) =>
              removeChoice(now, choice.name),
            )
          }
        />
      ))}
      {started.map(({ id, name }) => {
        const forget = () => setStarted((now) => now.filter((one) => one.id !== id));
        return (
          <OneChoice
            key={id}
            {...props}
            isNew
            choice={{ name, values: [] }}
            onChange={(how) => {
              onChange(how);
              forget();
              setBegun(name);
            }}
            onRename={(next) =>
              setStarted((now) => now.map((one) => (one.id === id ? { id, name: next } : one)))
            }
            onRemove={forget}
          />
        );
      })}
      <div>
        <Menu
          trigger={<Button icon={<Plus aria-hidden />}>{t("product.addChoice")}</Button>}
          finalFocus={false}
        >
          {[
            { name: t("product.size"), Icon: Ruler },
            { name: t("product.colour"), Icon: Palette },
          ]
            .filter(({ name }) => !names.includes(name))
            .map(({ name, Icon }) => (
              <MenuItem key={name} onClick={() => start(name)}>
                <Icon aria-hidden />
                {name}
              </MenuItem>
            ))}
          <MenuItem onClick={() => start("")}>
            <Tag aria-hidden />
            {t("product.something")}
          </MenuItem>
        </Menu>
      </div>
    </div>
  );
}

interface OneChoiceProps extends Omit<ChoicesEditorProps, "choices"> {
  choice: Choice;
  /** Somebody is about to write in it, so it gets the focus. */
  isNew: boolean;
  onRename: (name: string) => void;
  onRemove: () => void;
}

function OneChoice({
  choice: { name, values },
  variants,
  pictures,
  isNew,
  onChange,
  onChangeWithUndo,
  onRename,
  onRemove,
}: OneChoiceProps) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(name);
  const [text, setText] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const called = label.trim();
  useEffect(() => {
    // Without a name yet, that comes first.
    if (isNew) (nameInput.current?.value ? input : nameInput).current?.focus();
  }, [isNew]);

  /** Takes "S, M, L" as three. */
  function add(typed: string) {
    const all = typed
      .split(/[,;\n]/u)
      .map((one) => one.trim())
      .filter(Boolean);
    setText("");
    if (!all.length || !called) return;
    onChange((now) => all.reduce((made, value) => addValue(made, called, value), now));
  }
  function press(event: KeyboardEvent) {
    if (event.key !== "Enter" && event.key !== ",") return;
    event.preventDefault();
    add(text);
  }
  function rename() {
    if (called && called !== name) onRename(called);
    else setLabel(name);
  }

  return (
    <fieldset
      aria-label={called || t("product.something")}
      className="ring-line grid gap-3 rounded-xl p-3 ring-1 ring-inset"
    >
      <div className="flex items-center gap-2">
        <input
          ref={nameInput}
          aria-label={t("product.choiceName")}
          placeholder={t("product.choiceNameExample")}
          value={label}
          onChange={({ target }) => setLabel(target.value)}
          onBlur={rename}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            input.current?.focus();
          }}
          className={`${controlClass} max-w-48 font-medium`}
        />
        <span className="flex-1" />
        <IconButton label={t("fields.takeOut", { item: called })} onClick={onRemove}>
          <Trash2 aria-hidden />
        </IconButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {values.map((value, index) => (
          <Value
            key={value}
            {...{ value, variants, pictures, onChange }}
            choice={name}
            isFirst={index === 0}
            isLast={index === values.length - 1}
            onRemove={() =>
              onChangeWithUndo(t("fields.removed", { item: value }), (now) =>
                removeValue(now, name, value),
              )
            }
          />
        ))}
        <input
          ref={input}
          aria-label={t("product.addValue", { name: called })}
          placeholder={t(values.length ? "product.another" : "product.valuesExample")}
          enterKeyHint="enter"
          value={text}
          onChange={({ target }) => setText(target.value)}
          onKeyDown={press}
          onBlur={() => add(text)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            if (!/[,;\n]/u.test(pasted)) return;
            event.preventDefault();
            add(pasted);
          }}
          className={`${controlClass} max-w-44 flex-1 basis-28`}
        />
      </div>
    </fieldset>
  );
}

interface ValueProps extends Pick<OneChoiceProps, "variants" | "pictures" | "onChange"> {
  choice: string;
  value: string;
  isFirst: boolean;
  isLast: boolean;
  onRemove: () => void;
}

/** One value as a button, with everything that can be done with it. */
function Value({
  choice,
  value,
  variants,
  pictures,
  isFirst,
  isLast,
  onChange,
  onRemove,
}: ValueProps) {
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
            className="flex min-h-11 items-center gap-2 rounded-lg py-1 pl-3 lg:min-h-9"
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
        <MenuSeparator />
        <MenuItem onClick={onRemove}>
          <Trash2 aria-hidden />
          {t("fields.remove")}
        </MenuItem>
      </Menu>
      <button
        type="button"
        aria-label={t("fields.takeOut", { item: value })}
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
