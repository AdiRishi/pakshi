import { Button, LongTextField, Notice, SortableList, TextField } from "@repo/ui";
import { Heading, ImageIcon, Link2, Pilcrow, X } from "lucide-react";
import { useRef } from "react";

import type { Question } from "../api.ts";
import { words as ofFields } from "../fields/words.ts";
import { useWords } from "../i18n/words.ts";
import { FromLibrary } from "../media/from-library.tsx";
import { useMayOpen } from "../shell/menu.tsx";
import { emailPicture } from "./data.ts";
import { words } from "./words.ts";

type Part = Question<"email.preview_draft">["parts"][number];
export interface Block {
  id: string;
  part: Part;
}

export const newBlock = (part: Part): Block => ({ id: crypto.randomUUID(), part });

interface BlocksProps {
  language: string;
  blocks: readonly Block[];
  onChange: (blocks: readonly Block[]) => void;
}

export function DraftBlocks({ language, blocks, onChange }: BlocksProps) {
  const text = useWords(words);
  const { remove } = useWords(ofFields);
  const canPick = useMayOpen()("/media");
  const added = useRef<string>(undefined);
  function add(part: Part) {
    const block = newBlock(part);
    added.current = block.id;
    onChange([...blocks, block]);
  }
  const nameOf = ({ part }: Block) => {
    if ("heading" in part) return text.places.heading;
    if ("text" in part) return text.paragraph;
    if ("button" in part) return text.places.button;
    return text.picture;
  };
  const label = (block: Block) => `${nameOf(block)} ${blocks.indexOf(block) + 1}`;
  return (
    <>
      {blocks.length > 0 && (
        <SortableList
          label={text.blocks}
          items={blocks}
          valueOf={(block) => block.id}
          labelOf={label}
          onOrder={onChange}
        >
          {(block) => (
            <div
              className="flex items-start gap-1"
              ref={(element) => {
                if (element && added.current === block.id) {
                  added.current = undefined;
                  element.querySelector<HTMLElement>("input, textarea, button")?.focus();
                }
              }}
            >
              <div className="grid min-w-0 flex-1 gap-2">
                <BlockFields
                  part={block.part}
                  language={language}
                  canPick={canPick}
                  onChange={(part) =>
                    onChange(blocks.map((one) => (one === block ? { ...block, part } : one)))
                  }
                />
              </div>
              <Button
                variant="quiet"
                label={remove}
                about={label(block)}
                isIconOnly
                icon={<X aria-hidden />}
                onAction={() => onChange(blocks.filter((one) => one !== block))}
              />
            </div>
          )}
        </SortableList>
      )}
      {blocks.length < 100 && (
        <div className="flex flex-wrap gap-2">
          <Button
            label={text.addHeading}
            icon={<Heading aria-hidden />}
            onAction={() => add({ heading: "" })}
          />
          <Button
            label={text.addParagraph}
            icon={<Pilcrow aria-hidden />}
            onAction={() => add({ text: "" })}
          />
          <Button
            label={text.addButton}
            icon={<Link2 aria-hidden />}
            onAction={() => add({ button: { label: "", url: "" } })}
          />
          {canPick && (
            <Button
              label={text.addPicture}
              icon={<ImageIcon aria-hidden />}
              onAction={() => add({ picture: { file: null, alt: "" } })}
            />
          )}
        </div>
      )}
    </>
  );
}

interface BlockFieldsProps {
  part: Part;
  language: string;
  canPick: boolean;
  onChange: (part: Part) => void;
}

function BlockFields({ part, language, canPick, onChange }: BlockFieldsProps) {
  const text = useWords(words);
  if ("heading" in part)
    return (
      <TextField
        label={text.places.heading}
        lang={language}
        value={part.heading}
        onChange={(heading) => onChange({ heading })}
      />
    );
  if ("text" in part)
    return (
      <LongTextField
        label={text.paragraph}
        lang={language}
        value={part.text}
        onChange={(value) => onChange({ text: value })}
      />
    );
  if ("button" in part) {
    const { button } = part;
    return (
      <>
        <TextField
          label={text.buttonLabel}
          lang={language}
          value={button.label}
          onChange={(label) => onChange({ button: { ...button, label } })}
        />
        <TextField
          label={text.url}
          type="url"
          placeholder="https://"
          value={button.url}
          onChange={(url) => onChange({ button: { ...button, url } })}
        />
      </>
    );
  }
  const { picture } = part;
  return (
    <>
      {picture === null ? (
        <Notice tone="waiting">{text.unavailablePicture}</Notice>
      ) : (
        <p className="font-medium">{picture.file ? text.chosen : text.picture}</p>
      )}
      {canPick && (
        <>
          <FromLibrary
            wanted={emailPicture}
            onPick={({ id, alt }) => onChange({ picture: { file: id, alt: alt[language] ?? "" } })}
          />
          <p className="text-muted-foreground text-sm">{text.held}</p>
        </>
      )}
      {picture && (
        <TextField
          label={text.alt}
          lang={language}
          value={picture.alt}
          onChange={(alt) => onChange({ picture: { ...picture, alt } })}
        />
      )}
    </>
  );
}
