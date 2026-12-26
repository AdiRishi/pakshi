import {
  Button,
  GroupField,
  LongTextField,
  MediaField,
  SortableList,
  TextField,
  type SearchMedia,
} from "@repo/ui";
import { Heading, Image, MousePointerClick, Pilcrow, X } from "lucide-react";
import { useEffect, useRef } from "react";

import { LinkChoice } from "../fields/link.tsx";
import { useWords } from "../i18n/words.ts";
import { searchLibrary, uploadFile } from "../media/data.ts";
import { newPart, partKinds } from "./data.ts";
import type { LetterPart, PartKind } from "./pretended.ts";
import { words } from "./words.ts";

/** What every mail program shows. */
const pictureTypes = ["image/png", "image/jpeg", "image/gif"];
const library: SearchMedia = searchLibrary(
  { kind: "picture", types: pictureTypes, maxBytes: 10_000_000 },
  () => {},
);

const icons: Record<PartKind, React.ReactNode> = {
  text: <Pilcrow aria-hidden />,
  heading: <Heading aria-hidden />,
  picture: <Image aria-hidden />,
  button: <MousePointerClick aria-hidden />,
};

interface PartsFieldProps {
  language: string;
  value: readonly LetterPart[];
  error?: string | undefined;
  /** What is wrong in one part, by its ID and the name of its field. */
  mistakeAt: (part: string, field: string) => string | undefined;
  onChange: (parts: readonly LetterPart[]) => void;
}

/** The parts of a letter, one below the other as their readers see them. */
export function PartsField({ language, value, error, mistakeAt, onChange }: PartsFieldProps) {
  const text = useWords(words);
  const list = useRef<HTMLDivElement>(null);
  const added = useRef<string>(undefined);
  useEffect(() => {
    if (added.current === undefined) return;
    const part = list.current?.querySelector(`[data-part="${added.current}"]`);
    part?.querySelector<HTMLElement>("input, textarea, button")?.focus();
    added.current = undefined;
  }, [value]);
  const nameOf = (part: LetterPart) => {
    const own =
      part.kind === "button" ? part.label : part.kind === "picture" ? part.alt : part.text;
    return [text.part[part.kind], own.trim().slice(0, 40)].filter(Boolean).join(": ");
  };
  return (
    <GroupField label={text.parts} hint={text.partsHint} error={error}>
      <div ref={list}>
        {value.length > 0 && (
          <SortableList
            label={text.parts}
            items={value}
            valueOf={({ id }) => id}
            labelOf={nameOf}
            onOrder={onChange}
          >
            {(part) => (
              <div data-part={part.id} className="flex items-start gap-1 py-1.5">
                <div className="grid min-w-0 flex-1 gap-3">
                  <PartFields
                    part={part}
                    language={language}
                    mistakeAt={(field) => mistakeAt(part.id, field)}
                    onChange={(next) => onChange(value.map((one) => (one === part ? next : one)))}
                  />
                </div>
                <Button
                  variant="quiet"
                  isIconOnly
                  label={text.remove(nameOf(part))}
                  icon={<X aria-hidden />}
                  onAction={() => onChange(value.filter((one) => one !== part))}
                />
              </div>
            )}
          </SortableList>
        )}
      </div>
      <fieldset aria-label={text.addPart} className="flex flex-wrap items-center gap-2 pt-1">
        <span aria-hidden className="text-muted-foreground">
          {text.addPart}
        </span>
        {partKinds.map((kind) => (
          <Button
            key={kind}
            label={text.part[kind]}
            icon={icons[kind]}
            onAction={() => {
              const part = newPart(kind);
              added.current = part.id;
              onChange([...value, part]);
            }}
          />
        ))}
      </fieldset>
    </GroupField>
  );
}

interface PartFieldsProps {
  part: LetterPart;
  language: string;
  mistakeAt: (field: string) => string | undefined;
  onChange: (part: LetterPart) => void;
}

function PartFields({ part, language, mistakeAt, onChange }: PartFieldsProps) {
  const text = useWords(words);
  if (part.kind === "text")
    return (
      <LongTextField
        label={text.part.text}
        lang={language}
        rows={4}
        value={part.text}
        error={mistakeAt("text")}
        onChange={(next) => onChange({ ...part, text: next })}
      />
    );
  if (part.kind === "heading")
    return (
      <TextField
        label={text.part.heading}
        lang={language}
        value={part.text}
        error={mistakeAt("text")}
        onChange={(next) => onChange({ ...part, text: next })}
      />
    );
  if (part.kind === "button")
    return (
      <>
        <TextField
          label={text.label}
          lang={language}
          value={part.label}
          error={mistakeAt("label")}
          onChange={(label) => onChange({ ...part, label })}
        />
        <LinkChoice
          link={part.link}
          titles={[]}
          error={mistakeAt("link")}
          onChange={(link) => onChange({ ...part, link })}
        />
      </>
    );
  return (
    <>
      <MediaField
        label={text.part.picture}
        accept={pictureTypes.join(",")}
        upload={uploadFile}
        library={library}
        value={part.picture ? [part.picture] : []}
        error={mistakeAt("picture")}
        onChange={([picture = null]) => onChange({ ...part, picture })}
      />
      <TextField
        label={text.alt}
        hint={text.altHint}
        lang={language}
        value={part.alt}
        error={mistakeAt("alt")}
        onChange={(alt) => onChange({ ...part, alt })}
      />
    </>
  );
}
