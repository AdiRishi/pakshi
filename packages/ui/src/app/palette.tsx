import { useAsyncOptions } from "@ui-sdk/react/async-options";
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandItemIcon,
  CommandList,
  CommandStatus,
} from "@ui-sdk/react/command";
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogShortcut,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { Search } from "lucide-react";
import { useRef, useState } from "react";

import type { DoAction } from "../actions/action.ts";
import { runAction } from "../actions/question.tsx";
import { useUi } from "./context.ts";
import { inBackground } from "./in-background.ts";

export interface PaletteItem extends DoAction {
  readonly id: string;
  /** What tells two with the same name apart. */
  readonly hint?: string;
}

export interface PaletteGroup {
  readonly label: string;
  readonly items: readonly PaletteItem[];
  /** Nobody knows what is in it, because it didn't answer. */
  readonly hasFailed?: boolean;
}

interface CommandPaletteProps {
  /** What is always there, with the pages before what somebody can begin. */
  groups: readonly PaletteGroup[];
  /** Asks the server for records, such as orders and customers. */
  search: (text: string, options: { readonly signal: AbortSignal }) => Promise<PaletteGroup[]>;
  /**
   * What somebody can do with what they typed if nothing has it, such as adding a person. It waits
   * until every part has answered.
   */
  onNothing?: ((text: string) => PaletteGroup) | undefined;
}

/** People leave out accents and capitals, and write words in the order in which they think of them. */
const plain = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLocaleLowerCase();

/** Finds a page, a record or something to do, from anywhere, with a button and with ⌘K. */
export function CommandPalette(props: CommandPaletteProps) {
  const { texts } = useUi();
  const [isOpen, setIsOpen] = useState(false);
  const hasChosen = useRef(false);
  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        hasChosen.current = false;
        setIsOpen(next);
      }}
    >
      <DialogTrigger
        shortcut="mod+k"
        data-variant="search"
        className="pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        <Search aria-hidden />
        <span className="max-md:sr-only">{texts.palette.open}</span>
        <DialogShortcut className="max-md:hidden" />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent
        finalFocus={() => (hasChosen.current ? document.querySelector("main") : null)}
        className="top-[12dvh] mt-0 w-[min(36rem,100%-2rem)] gap-0 p-0"
      >
        <DialogTitle className="sr-only">{texts.palette.open}</DialogTitle>
        <Palette
          {...props}
          onChoose={() => {
            hasChosen.current = true;
            setIsOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

function Palette({
  groups,
  search,
  onNothing,
  onChoose,
}: CommandPaletteProps & { onChoose: () => void }) {
  const { language, texts, explain } = useUi();
  const [query, setQuery] = useState("");
  const found = useAsyncOptions(search, { minLength: 2 });
  const words = plain(query).split(/\s+/u).filter(Boolean);
  /** 2 if it begins with what somebody typed, and 1 if it has all of it, in whole words. */
  const fit = ({ label }: PaletteItem) => {
    const own = ` ${plain(label)} `;
    if (own.startsWith(` ${words.join(" ")} `)) return 2;
    return words.every((word) => own.includes(` ${word} `)) ? 1 : 0;
  };
  const begins = ({ items: [item] }: Pick<PaletteGroup, "items">) =>
    item !== undefined && fit(item) === 2;
  const [first, ...others] = groups
    .map(({ label, items }) => ({
      label,
      items: items
        .filter(({ label: own }) => words.every((word) => plain(own).includes(word)))
        .toSorted((one, other) => fit(other) - fit(one)),
    }))
    .filter(({ items }) => items.length > 0)
    // "New" is how an action begins, and "tickets" is only somewhere in one.
    .toSorted((one, other) => Number(begins(other)) - Number(begins(one)));
  const records = found.items.filter(({ items }) => items.length > 0);
  const isNamed = first?.items[0] !== undefined && fit(first.items[0]) > 0;
  // The word can be the name of a page. Otherwise somebody who types a name looks for a record.
  const shown = first
    ? isNamed
      ? [first, ...records, ...others]
      : [...records, first, ...others]
    : records;
  const failed = found.items.filter(({ hasFailed }) => hasFailed).map(({ label }) => label);
  const isAnswered = found.status === "idle" && found.query === query && query.trim().length >= 2;
  if (!shown.length && !failed.length && isAnswered && onNothing)
    shown.push(onNothing(query.trim()));
  const all = shown.flatMap(({ items }) => items);
  return (
    <Command
      filter={false}
      status={found.status}
      query={query}
      onQueryChange={(next) => {
        setQuery(next);
        found.setQuery(next);
      }}
      onAction={(id) => {
        const item = all.find((one) => one.id === id);
        onChoose();
        if (item) inBackground(runAction(item, explain));
      }}
      className="w-full border-0"
    >
      <CommandInput aria-label={texts.palette.search} placeholder={texts.palette.search} />
      <CommandList className="max-h-[50dvh]">
        {shown.map(({ label, items }) => (
          <CommandGroup key={label}>
            <CommandGroupLabel>{label}</CommandGroupLabel>
            {items.map((item) => (
              <CommandItem
                key={item.id}
                value={item.id}
                label={item.label}
                disabled={item.isDisabled}
              >
                {item.icon !== undefined && <CommandItemIcon>{item.icon}</CommandItemIcon>}
                <span className="min-w-0 truncate">{item.label}</span>
                {item.hint !== undefined && (
                  <span className="text-muted-foreground min-w-0 truncate">{item.hint}</span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <CommandStatus className="text-muted-foreground p-3 empty:hidden">
        {({ status, loading }) => {
          if (status === "error") return texts.pick.failed;
          if (failed.length) {
            return texts.palette.failed(new Intl.ListFormat(language).format(failed));
          }
          if (all.length) return null;
          return loading ? texts.pick.searching : texts.pick.nothing;
        }}
      </CommandStatus>
    </Command>
  );
}
