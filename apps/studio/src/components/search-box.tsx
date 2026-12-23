import { Search, X } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";

interface SearchBoxProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

export function useSearchInput(value: string, onChange: SearchBoxProps["onChange"]) {
  const [text, setText] = useState(value);
  const [sent, setSent] = useState(value);
  const [seen, setSeen] = useState(value);

  // Follow a search changed elsewhere, such as Back or Clear filters, but never undo typing.
  if (value !== seen) {
    setSeen(value);
    if (value !== sent) {
      setSent(value);
      setText(value);
    }
  }

  const send = useEffectEvent((next: string) => {
    setSent(next);
    onChange(next);
  });
  useEffect(() => {
    if (text.trim() === value) return;
    const timer = setTimeout(() => send(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text, value]);

  return { value: text, onChange: setText };
}

export function SearchBox({ label, value, onChange }: SearchBoxProps) {
  const input = useSearchInput(value, onChange);
  return <SearchInput label={label} {...input} />;
}

export function SearchInput({ label, value: text, onChange: setText }: SearchBoxProps) {
  const { t } = useTranslation();
  return (
    <div className="relative">
      <Search
        aria-hidden
        className="text-muted pointer-events-none absolute inset-y-0 left-3 my-auto size-4"
      />
      <input
        type="text"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
        className="bg-mist placeholder:text-muted focus:ring-mint-ink h-11 w-full rounded-lg px-9 text-base focus:bg-white focus:ring-2 focus:outline-none focus:ring-inset lg:h-9 lg:text-sm"
      />
      {text && (
        <button
          type="button"
          aria-label={t("common.clearSearch")}
          onClick={() => setText("")}
          className="text-muted hover:text-ink absolute inset-y-0 right-0 grid w-9 place-items-center rounded-lg"
        >
          <X aria-hidden className="size-4" />
        </button>
      )}
    </div>
  );
}
