import type { StoredImage } from "@repo/definition/wire";
import { Palette, Plus, Ruler, Tag, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";

import { Button, IconButton } from "../../components/button.tsx";
import { controlClass } from "../../components/field.tsx";
import { Menu, MenuItem } from "../../components/menu.tsx";
import type { Item } from "../../fields/values.ts";
import { words as fieldWords } from "../../fields/words.ts";
import { useWords } from "../../i18n/words.ts";
import { ChoiceValue } from "./choice-value.tsx";
import { words } from "./variant-words.ts";
import { addValue, removeChoice, removeValue, renameChoice, type Choice } from "./variants.ts";

const separator = /[;\n]/u;

type How = (variants: readonly Item[]) => readonly Item[];
interface ChoicesEditorProps {
  choices: readonly Choice[];
  variants: readonly Item[];
  pictures: readonly StoredImage[];
  onChange: (how: How) => void;
  onChangeWithUndo: (title: string, how: How) => void;
}

/** Sizes, colours and whatever else a buyer chooses. Each new value makes the variants with it. */
export function ChoicesEditor({ choices, ...props }: ChoicesEditorProps) {
  const labels = useWords(words);
  const fieldText = useWords(fieldWords);
  /** A choice without a value yet. With its first one it becomes the last of `choices`. */
  const [started, setStarted] = useState<string>();
  const names = choices.map(({ name }) => name);
  const isStarted = started !== undefined;
  const all = isStarted ? [...choices, { name: started, values: [] }] : choices;
  return (
    <div className="grid gap-4">
      {all.length === 0 && (
        <p className="text-muted-foreground text-sm text-pretty">{labels.choicesHelp}</p>
      )}
      {all.map((choice, index) => (
        // A choice keeps its place when it gets another name or its first value, and so the focus.
        <OneChoice
          key={index}
          {...props}
          choice={choice}
          onChange={(how) => {
            props.onChange(how);
            if (!choice.values.length) setStarted(undefined);
          }}
          onRename={(next) => {
            if (choice.values.length) props.onChange((now) => renameChoice(now, choice.name, next));
            else if (!names.includes(next)) setStarted(next);
          }}
          onRemove={() => {
            if (choice.values.length)
              props.onChangeWithUndo(fieldText.removed(choice.name), (now) =>
                removeChoice(now, choice.name),
              );
            else setStarted(undefined);
          }}
        />
      ))}
      {!isStarted && (
        <div>
          <Menu
            trigger={<Button icon={<Plus aria-hidden />}>{labels.addChoice}</Button>}
            finalFocus={false}
          >
            {[
              { name: labels.size, Icon: Ruler },
              { name: labels.colour, Icon: Palette },
            ]
              .filter(({ name }) => !names.includes(name))
              .map(({ name, Icon }) => (
                <MenuItem key={name} onClick={() => setStarted(name)}>
                  <Icon aria-hidden />
                  {name}
                </MenuItem>
              ))}
            <MenuItem onClick={() => setStarted("")}>
              <Tag aria-hidden />
              {labels.something}
            </MenuItem>
          </Menu>
        </div>
      )}
    </div>
  );
}

interface OneChoiceProps extends Omit<ChoicesEditorProps, "choices"> {
  choice: Choice;
  onRename: (name: string) => void;
  onRemove: () => void;
}

function OneChoice({
  choice: { name, values },
  variants,
  pictures,
  onChange,
  onChangeWithUndo,
  onRename,
  onRemove,
}: OneChoiceProps) {
  const labels = useWords(words);
  const fieldText = useWords(fieldWords);
  /** What somebody is writing instead of the name. */
  const [typed, setTyped] = useState<string>();
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const isNew = values.length === 0;
  useEffect(() => {
    // Whoever adds a choice goes on writing in it. Without a name yet, that comes first.
    if (isNew) (nameInput.current?.value ? input : nameInput).current?.focus();
  }, [isNew]);

  function add(more: string) {
    if (!name) return;
    const all = more
      .split(separator)
      .map((one) => one.trim())
      .filter(Boolean);
    setText("");
    if (all.length) onChange((now) => all.reduce((made, one) => addValue(made, name, one), now));
  }
  function press(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    add(text);
  }
  function rename() {
    const next = typed?.trim();
    if (next && next !== name) onRename(next);
    setTyped(undefined);
  }

  return (
    <fieldset
      aria-label={name || labels.something}
      className="ring-line grid gap-3 rounded-xl p-3 ring-1 ring-inset"
    >
      <div className="flex items-center gap-2">
        <input
          ref={nameInput}
          aria-label={labels.choiceName}
          placeholder={labels.choiceNameExample}
          value={typed ?? name}
          onChange={({ target }) => setTyped(target.value)}
          onBlur={rename}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            input.current?.focus();
          }}
          className={`${controlClass} max-w-48 font-medium`}
        />
        <span className="flex-1" />
        <IconButton label={fieldText.removeOne(name)} onClick={onRemove}>
          <Trash2 aria-hidden />
        </IconButton>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {values.map((value, index) => (
          <ChoiceValue
            key={value}
            {...{ value, variants, pictures, onChange }}
            choice={name}
            isFirst={index === 0}
            isLast={index === values.length - 1}
            onRemove={() =>
              onChangeWithUndo(fieldText.removed(value), (now) => removeValue(now, name, value))
            }
          />
        ))}
        <input
          ref={input}
          aria-label={labels.addValue(name)}
          placeholder={values.length ? labels.another : labels.valuesExample}
          enterKeyHint="enter"
          value={text}
          onChange={({ target }) => setText(target.value)}
          onKeyDown={press}
          onBlur={() => add(text)}
          onPaste={(event) => {
            const pasted = event.clipboardData.getData("text");
            if (!separator.test(pasted)) return;
            event.preventDefault();
            add(pasted);
          }}
          className={`${controlClass} max-w-44 flex-1 basis-28`}
        />
      </div>
    </fieldset>
  );
}
