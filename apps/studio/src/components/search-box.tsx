import { useSettledChange } from "@repo/ui";
import { useRouter } from "@tanstack/react-router";
import { Search, X } from "lucide-react";
import { useState } from "react";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";
interface SearchBoxProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

export function SearchBox({ label, value, onChange }: SearchBoxProps) {
  const labels = useWords(words);
  const router = useRouter();
  const [text, setText] = useState(value);
  const [sent, setSent] = useState(value);
  const [seen, setSeen] = useState(value);

  // Follow a search that changed elsewhere, such as with Back, but never undo typing.
  if (value !== seen) {
    setSeen(value);
    if (value !== sent) {
      setSent(value);
      setText(value);
    }
  }

  useSettledChange(text, value, (typed) => {
    const next = typed.trim();
    if (next === value) return;
    // Somebody opened something meanwhile. Searching now would bring them back to the list.
    if (router.latestLocation.pathname !== router.state.resolvedLocation?.pathname) return;
    setSent(next);
    onChange(next);
  });

  return (
    <div className="relative min-w-40 flex-1 sm:max-w-72">
      <Search
        aria-hidden
        className="text-muted-foreground pointer-events-none absolute inset-y-0 left-3 my-auto size-4"
      />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={label}
        placeholder={labels.search}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="bg-wash placeholder:text-muted-foreground focus:ring-accent focus:bg-raised h-11 w-full rounded-lg px-9 text-base focus:ring-2 focus:outline-none focus:ring-inset lg:h-9"
      />
      {text && (
        <button
          type="button"
          aria-label={labels.clearSearch}
          onClick={() => setText("")}
          className="text-muted-foreground hover:text-ink absolute inset-y-0 right-0 grid w-10 place-items-center rounded-lg"
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}
