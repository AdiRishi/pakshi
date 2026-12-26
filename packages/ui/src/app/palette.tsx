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
import { useState } from "react";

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
  /** What is always there: the pages, and what somebody can begin. */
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
  return (
    <Dialog open={isOpen} onOpenChange={(next) => setIsOpen(next)}>
      <DialogTrigger shortcut="mod+k" data-variant="search" className="pointer-coarse:min-w-11">
        <Search aria-hidden />
        <span className="max-md:sr-only">{texts.palette.open}</span>
        <DialogShortcut className="max-md:hidden" />
      </DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="top-[12dvh] mt-0 w-[min(36rem,100%-2rem)] gap-0 p-0">
        <DialogTitle className="sr-only">{texts.palette.open}</DialogTitle>
        <Palette {...props} onClose={() => setIsOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Palette({
  groups,
  search,
  onNothing,
  onClose,
}: CommandPaletteProps & { onClose: () => void }) {
  const { language, texts, explain } = useUi();
  const [query, setQuery] = useState("");
  const found = useAsyncOptions(search, { minLength: 2 });
  const words = plain(query).split(/\s+/u).filter(Boolean);
  const beginsWith = ({ items }: PaletteGroup) =>
    words.length > 0 && items.some(({ label }) => plain(label).startsWith(words.join(" ")));
  const fixed = groups
    .map(({ label, items }) => ({
      label,
      items: items.filter(({ label: own }) => words.every((word) => plain(own).includes(word))),
    }))
    .filter(({ items }) => items.length > 0)
    // Whoever types "news" wants the page with that name before "New in News".
    .toSorted((one, other) => Number(beginsWith(other)) - Number(beginsWith(one)));
  // Records stand first, because somebody who types a name looks for one.
  const shown = [...found.items.filter(({ items }) => items.length > 0), ...fixed];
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
        onClose();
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
