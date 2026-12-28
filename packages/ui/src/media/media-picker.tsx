import { useAsyncOptions } from "@ui-sdk/react/async-options";
import { Input } from "@ui-sdk/react/input";
import { usePart, usePrimitive } from "@ui-sdk/react/primitive";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { toError } from "../app/to-error.ts";
import { Dialog } from "../overlay/dialog.tsx";
import { Empty, Failed, Loading } from "../page/states.tsx";
import type { Medium, SearchMedia } from "./medium.ts";
import { pictureGrid } from "./picture-grid.ts";
import { Thumbnail } from "./thumbnail.tsx";

interface MediaPickerProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  search: SearchMedia;
  /** How many more can be chosen. */
  room: number;
  onPick: (media: Medium[]) => void;
}

/** What is stored already, to choose from. */
export function MediaPicker({ isOpen, onOpenChange, ...picker }: MediaPickerProps) {
  const { texts } = useUi();
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} title={texts.media.library} isWide>
      <Picker {...picker} onClose={() => onOpenChange(false)} />
    </Dialog>
  );
}

interface PickerProps extends Omit<MediaPickerProps, "isOpen" | "onOpenChange"> {
  onClose: () => void;
}

function Picker({ search, room, onPick, onClose }: PickerProps) {
  const { texts } = useUi();
  const [failedPage, setFailedPage] = useState(0);
  const found = useAsyncOptions<Medium>(
    async (text, options) => {
      try {
        return await search(text, options);
      } catch (error) {
        if (!options.signal.aborted) setFailedPage(options.page);
        throw error;
      }
    },
    { immediate: true },
  );
  const hasFailed = found.status === "error";
  // What it found before a failed search is the answer to another question. More of it isn't.
  const lacksAnswer = hasFailed && failedPage === 0;
  const lacksMore = hasFailed && !lacksAnswer;
  const end = useRef<HTMLDivElement>(null);
  // It is larger than the button was, so it would begin just below what somebody sees.
  useEffect(() => {
    if (lacksMore) end.current?.scrollIntoView({ block: "nearest" });
  }, [lacksMore]);
  // What was chosen stays chosen while somebody searches for more.
  const [chosen, setChosen] = useState<readonly Medium[]>([]);
  const ids = chosen.map(({ id }) => id);
  const grid = usePrimitive(pictureGrid, {
    items: found.items.map(({ id, name }) => ({ value: id, label: name })),
    selected: ids,
    most: room,
    onSelectedChange: (selected) =>
      setChosen(
        selected.flatMap((id) => [...chosen, ...found.items].find((one) => one.id === id) ?? []),
      ),
  });
  const list = usePart(
    grid,
    "root",
    {},
    {
      "aria-label": texts.media.library,
      className: "grid grid-cols-3 gap-3 p-1 sm:grid-cols-5",
      children: found.items.map((medium) => (
        <Picture key={medium.id} value={medium.id}>
          <span className="relative block">
            <Thumbnail medium={medium} />
            {ids.includes(medium.id) && (
              <span className="bg-primary text-primary-foreground absolute end-1 top-1 p-0.5">
                <Check aria-hidden className="size-4" />
              </span>
            )}
          </span>
          <span className="line-clamp-2 pt-1 text-xs wrap-anywhere">{medium.name}</span>
        </Picture>
      )),
    },
    "div",
  );

  return (
    <>
      <Input
        type="search"
        className="shrink-0"
        aria-label={texts.media.search}
        placeholder={texts.media.search}
        onValueChange={(text) => found.setQuery(text)}
      />
      <div className="min-h-48 overflow-y-auto">
        {lacksAnswer ? (
          <Failed error={toError(found.error)} onRetry={found.reload} />
        ) : found.items.length > 0 ? (
          list
        ) : found.status === "loading" ? (
          <Loading />
        ) : (
          <Empty title={texts.table.nothingFound} />
        )}
        {!lacksAnswer && found.hasMore && (
          <div ref={end} className="pt-3">
            {lacksMore && <Failed error={toError(found.error)} />}
            {/* One button for both, which keeps the focus. */}
            <Button
              label={lacksMore ? texts.tryAgain : texts.media.more}
              onAction={found.loadMore}
            />
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <output className="text-muted-foreground me-auto min-w-0 wrap-anywhere tabular-nums">
          {room > 1 ? texts.media.chosen(chosen.length, room) : chosen[0]?.name}
        </output>
        <Button label={texts.cancel} onAction={onClose} />
        <Button
          variant="solid"
          label={texts.media.pick(chosen.length)}
          isDisabled={!chosen.length}
          onAction={() => {
            onPick([...chosen]);
            onClose();
          }}
        />
      </div>
    </>
  );
}

const Picture = ({ value, children }: { value: string; children: ReactNode }) =>
  usePart(
    pictureGrid,
    "item",
    { value },
    {
      className:
        "focus-visible:outline-ring min-w-0 cursor-pointer data-selected:outline-primary data-selected:outline-2 data-selected:outline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2",
      children,
    },
    "div",
  );
