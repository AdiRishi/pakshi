import { Input } from "@ui-sdk/react/input";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useEffect, useRef, useState } from "react";

import { useLatest } from "../app/use-latest.ts";

interface SearchProps {
  hint: string;
  value: string;
  onChange: (value: string) => void;
}

/** Asks when somebody stops typing. */
export function Search({ hint, value, onChange }: SearchProps) {
  const [draft, setDraft] = useState({ text: value, of: value });
  const text = draft.of === value ? draft.text : value;
  const input = useRef<HTMLInputElement>(null);
  useShortcut("/", () => input.current?.focus());
  const { read } = useLatest(onChange);
  useEffect(() => {
    if (text === value) return undefined;
    const timer = setTimeout(() => read()(text), 250);
    return () => clearTimeout(timer);
  }, [text, value, read]);
  return (
    <Input
      ref={input}
      type="search"
      aria-label={hint}
      placeholder={hint}
      value={text}
      onValueChange={(next) => setDraft({ text: next, of: value })}
      // A list can stand in a form, which Enter would send.
      onKeyDown={(event) => {
        if (event.key === "Enter") event.preventDefault();
      }}
      className="w-full @2xl:w-72"
    />
  );
}
