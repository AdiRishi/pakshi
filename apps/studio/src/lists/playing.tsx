import type { StoredFile } from "@repo/definition/wire";
import { Button, TextLink } from "@repo/ui";
import { Play, SkipBack, SkipForward, Square, X } from "lucide-react";
import { useState, type ReactElement } from "react";

import { Player } from "../fields/player.tsx";
import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

/** One recording in a list, in a row and a column of it. */
export interface Recording {
  readonly row: string;
  readonly column: string;
  readonly file: StoredFile;
  /** Whose it is, such as "Asha". */
  readonly title: string;
  /** What the column is called. */
  readonly label: string;
  readonly opens: ReactElement;
}
type Place = Pick<Recording, "row" | "column">;

const isAt = (place: Place | undefined, { row, column }: Place) =>
  place?.row === row && place.column === column;

/** Which recording of a list plays. There is only ever one. */
export function usePlaying() {
  const [place, setPlace] = useState<Place>();
  return {
    isNow: (one: Place) => isAt(place, one),
    choose: ({ row, column }: Place) => setPlace({ row, column }),
    stop: () => setPlace(undefined),
  };
}
export type Playing = ReturnType<typeof usePlaying>;

interface PlayButtonProps extends Place {
  playing: Playing;
  /** Whose recording it is, and which. */
  about: string;
}

/** Starts a recording from its row, so that nobody has to open a page to hear it. */
export function PlayButton({ playing, about, ...place }: PlayButtonProps) {
  const text = useWords(words);
  const isNow = playing.isNow(place);
  const Icon = isNow ? Square : Play;
  return (
    <span data-play={`${place.row} ${place.column}`} className="-my-1.5 inline-block">
      <Button
        isIconOnly
        variant={isNow ? "solid" : "outline"}
        label={isNow ? text.stop : text.play}
        about={about}
        icon={<Icon aria-hidden fill="currentColor" />}
        onAction={() => (isNow ? playing.stop() : playing.choose(place))}
      />
    </span>
  );
}

interface PlayingNowProps {
  recordings: readonly Recording[];
  playing: Playing;
}

/** Stays at the bottom of the window while the list goes by, with the way to the next recording. */
export function PlayingNow({ recordings, playing }: PlayingNowProps) {
  const text = useWords(words);
  const now = recordings.find(playing.isNow);
  if (!now) return null;
  const inColumn = recordings.filter(({ column }) => column === now.column);
  const at = inColumn.indexOf(now);
  const [before, after] = [inColumn[at - 1], inColumn[at + 1]];
  return (
    <section
      aria-label={text.playing}
      className="bg-background border-border sticky bottom-0 z-20 grid items-center gap-x-6 gap-y-2 border-t py-3 md:grid-cols-[minmax(0,1fr)_minmax(0,28rem)_auto]"
    >
      <p className="min-w-0">
        <span className="block truncate font-semibold">
          <TextLink link={now.opens}>{now.title}</TextLink>
        </span>
        <span className="text-muted-foreground block">{now.label}</span>
      </p>
      <Player
        key={`${now.row} ${now.file.id}`}
        autoPlay
        file={now.file}
        label={`${now.title}, ${now.label}`}
      />
      <div className="flex justify-center gap-1">
        <Button
          isIconOnly
          variant="quiet"
          label={text.playPrevious}
          isDisabled={!before}
          icon={<SkipBack aria-hidden />}
          onAction={() => before && playing.choose(before)}
        />
        <Button
          isIconOnly
          variant="quiet"
          label={text.playNext}
          isDisabled={!after}
          icon={<SkipForward aria-hidden />}
          onAction={() => after && playing.choose(after)}
        />
        <Button
          isIconOnly
          variant="quiet"
          label={text.close}
          icon={<X aria-hidden />}
          onAction={() => {
            // Else the keyboard would start again at the top of the page.
            document
              .querySelector<HTMLElement>(`[data-play="${now.row} ${now.column}"] button`)
              ?.focus();
            playing.stop();
          }}
        />
      </div>
    </section>
  );
}
