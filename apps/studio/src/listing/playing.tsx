import type { StoredFile } from "@repo/definition/wire";
import { Link, type LinkProps } from "@tanstack/react-router";
import { Play, SkipBack, SkipForward, Square, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { buttonClass, IconButton } from "../components/button.tsx";
import { Player } from "../fields/player.tsx";
import { linkClass } from "../fields/show.tsx";

/** One recording in a list, in a row and a column of it. */
export interface Recording {
  readonly row: string;
  readonly column: string;
  readonly file: StoredFile;
  /** Whose it is, such as "Asha". */
  readonly title: string;
  /** What the column is called. */
  readonly label: string;
  readonly opens: LinkProps;
}

const isSame = (one: Recording, other: Pick<Recording, "row" | "column"> | undefined) =>
  one.row === other?.row && one.column === other.column;

/** Which recording of a list plays. There is only ever one. */
export function usePlaying(recordings: readonly Recording[]) {
  const [chosen, setChosen] = useState<Pick<Recording, "row" | "column">>();
  return {
    now: recordings.find((one) => isSame(one, chosen)),
    choose: ({ row, column }: Recording) => setChosen({ row, column }),
    stop: () => setChosen(undefined),
  };
}
export type Playing = ReturnType<typeof usePlaying>;

const buttonId = ({ row, column }: Recording) => `play ${row} ${column}`;

/** Starts a recording from its row, so that nobody has to open a page to hear it. */
export function PlayButton({ recording, playing }: { recording: Recording; playing: Playing }) {
  const { t } = useTranslation();
  const { title, label } = recording;
  const isNow = isSame(recording, playing.now);
  const Icon = isNow ? Square : Play;
  return (
    <button
      id={buttonId(recording)}
      type="button"
      aria-label={t(isNow ? "files.stop" : "files.play", { what: `${title}, ${label}` })}
      title={recording.file.name}
      onClick={() => (isNow ? playing.stop() : playing.choose(recording))}
      // The link of the row covers everything that isn't above it.
      className={`${buttonClass({ variant: isNow ? "primary" : "secondary", iconOnly: true })} z-1`}
    >
      <Icon aria-hidden fill="currentColor" strokeWidth={1.5} />
    </button>
  );
}

/** Stays at the bottom of the window while the list goes by, with the way to the next recording. */
export function PlayingNow({
  recordings,
  playing: { now, choose, stop },
}: {
  recordings: readonly Recording[];
  playing: Playing;
}) {
  const { t } = useTranslation();
  if (!now) return null;
  const inColumn = recordings.filter(({ column }) => column === now.column);
  const at = inColumn.indexOf(now);
  const before = inColumn[at - 1];
  const after = inColumn[at + 1];
  return (
    <section
      aria-label={t("files.playing")}
      className="bg-raised shadow-pop sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 mt-4 grid gap-x-6 gap-y-2 rounded-xl p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,28rem)_auto] sm:items-center lg:bottom-5"
    >
      <p className="min-w-0 pr-12 pl-1 sm:pr-0">
        <Link {...now.opens} className={`${linkClass} line-clamp-1 font-semibold`}>
          {now.title}
        </Link>
        <span className="text-muted block text-sm">{now.label}</span>
      </p>
      <Player
        key={`${now.row} ${now.file.id}`}
        autoPlay
        file={now.file}
        label={`${now.title}, ${now.label}`}
      />
      <div className="flex justify-center gap-1">
        <IconButton
          label={t("files.previous")}
          disabled={!before}
          focusableWhenDisabled
          onClick={() => before && choose(before)}
        >
          <SkipBack aria-hidden />
        </IconButton>
        <IconButton
          label={t("files.next")}
          disabled={!after}
          focusableWhenDisabled
          onClick={() => after && choose(after)}
        >
          <SkipForward aria-hidden />
        </IconButton>
        <span className="absolute top-3 right-3 sm:static">
          <IconButton
            label={t("common.close")}
            onClick={() => {
              // Else the keyboard would start again at the top of the page.
              document.getElementById(buttonId(now))?.focus();
              stop();
            }}
          >
            <X aria-hidden />
          </IconButton>
        </span>
      </div>
    </section>
  );
}
