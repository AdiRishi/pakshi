import { useHydrated, useRouter } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { audioMessages } from "../audio-messages";
import { type WalkId, audioWalks, recordingAddress } from "../audio-walks";
import { type Listening, saveVisit } from "../listening";
import type { Locale } from "../locale";

declare module "react" {
  interface CSSProperties {
    "--path"?: number;
  }
}

type Phase = "loading" | "playing" | "paused" | "failed";

interface Playback {
  index: number;
  phase: Phase;
  time: number;
  length: number;
}

function clock(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const icons = {
  play: "M9 6.5v11l9-5.5z",
  pause: "M8 6.5h3v11H8zm5.5 0h3v11h-3z",
  locked: "M8 11V9a4 4 0 0 1 8 0v2h1v7H7v-7zm2 0h4V9a2 2 0 0 0-4 0z",
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg aria-hidden="true" width="38" height="38" viewBox="0 0 24 24" fill="currentColor">
      <path d={icons[name]} fillRule="evenodd" />
    </svg>
  );
}

interface ListeningTrailProps extends Listening {
  walk: WalkId;
  locale: Locale;
}

/** The path to the next stop fills in as the recording plays. */
export function ListeningTrail({ walk, locale, unlocked, visited }: ListeningTrailProps) {
  const t = audioMessages[locale];
  const hydrated = useHydrated();
  const router = useRouter();
  const audio = useRef<HTMLAudioElement>(null);
  const [playback, setPlayback] = useState<Playback | null>(null);
  const [heard, setHeard] = useState<readonly number[]>([]);
  const [saving, setSaving] = useState<Record<string, boolean | undefined>>({});
  const [failedStop, setFailedStop] = useState<string | null>(null);
  const { title, stops } = audioWalks[walk];

  function follow(changes: Partial<Playback>) {
    setPlayback((shown) => shown && { ...shown, ...changes });
  }

  function toggle(index: number) {
    const player = audio.current;
    if (!player) return;
    const same = playback?.index === index;
    if (same && !player.paused) return player.pause();
    if (!same || playback.phase === "failed") {
      player.src = recordingAddress(locale, walk, index);
      setPlayback({ index, phase: "loading", time: 0, length: 0 });
    }
    player.play().catch(() => {
      // The error event covers a recording that can't load. Any other refusal leaves it paused.
      if (!player.error && player.paused) follow({ phase: "paused" });
    });
    const stop = stops[index];
    if (stop && "mediaSession" in navigator)
      navigator.mediaSession.metadata = new MediaMetadata({
        title: stop.title[locale],
        artist: "Weekend Walks",
        album: title[locale],
      });
  }

  function mark(stop: string, wanted: boolean) {
    setSaving((pending) => ({ ...pending, [stop]: wanted }));
    setFailedStop(null);
    saveVisit({ data: { walk, stop, visited: wanted } })
      .then((saved) => {
        if (!saved) setFailedStop(stop);
        return router.invalidate();
      })
      .catch(() => setFailedStop(stop))
      .finally(() => setSaving((pending) => ({ ...pending, [stop]: undefined })));
  }

  return (
    <>
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- The field recordings have no speech, and each stop describes its sounds. */}
      <audio
        ref={audio}
        preload="none"
        onPlaying={() => follow({ phase: "playing" })}
        onWaiting={() => follow({ phase: "loading" })}
        onPause={({ currentTarget }) => {
          // A recording that can't load also pauses, after its error event.
          if (!currentTarget.error) follow({ phase: "paused" });
        }}
        onTimeUpdate={({ currentTarget: { currentTime, duration } }) =>
          follow({ time: currentTime, length: Number.isFinite(duration) ? duration : 0 })
        }
        onEnded={() => {
          if (playback) setHeard([...heard, playback.index]);
          follow({ phase: "paused", time: 0 });
        }}
        onError={() => {
          follow({ phase: "failed" });
          // Access may have ended while this page was open.
          router.invalidate().catch(reportError);
        }}
      />
      <ol className="listening">
        {stops.map((stop, index) => {
          const name = stop.title[locale];
          const playable = unlocked || index === 0;
          const now = playback?.index === index ? playback : null;
          const active = now?.phase === "playing" || now?.phase === "loading";
          const been = saving[stop.id] ?? visited.includes(stop.id);
          const progress = now && now.length > 0 ? now.time / now.length : 0;
          const path = been || heard.includes(index) ? 1 : progress;
          return (
            <li key={stop.id} style={{ "--path": path }}>
              {playable ? (
                <button
                  type="button"
                  disabled={!hydrated}
                  className="listening-stop"
                  data-active={active || undefined}
                  aria-label={active ? t.pause(name) : t.play(name)}
                  onClick={() => toggle(index)}
                >
                  <Icon name={active ? "pause" : "play"} />
                </button>
              ) : (
                <a
                  href="#unlock"
                  className="listening-stop"
                  data-locked
                  aria-label={t.unlock(name)}
                >
                  <Icon name="locked" />
                </a>
              )}
              <div className="min-w-0 pt-2.5">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <h3 className="text-2xl leading-tight font-bold tracking-[-0.03em]">{name}</h3>
                  {!unlocked && playable && (
                    <p className="bg-sun rounded-full px-3 py-0.5 text-sm font-bold">{t.free}</p>
                  )}
                </div>
                <p className="mt-2 max-w-[34rem] text-lg leading-relaxed">{stop.prompt[locale]}</p>
                {now && now.phase !== "failed" && (
                  <div className="mt-4 flex max-w-[34rem] items-center gap-4 tabular-nums">
                    <input
                      type="range"
                      className="seek"
                      min={0}
                      max={now.length || 1}
                      step={0.1}
                      value={now.time}
                      disabled={now.length === 0}
                      aria-label={t.position(name)}
                      aria-valuetext={clock(now.time)}
                      onChange={({ target }) => {
                        if (!audio.current) return;
                        audio.current.currentTime = target.valueAsNumber;
                        follow({ time: target.valueAsNumber });
                      }}
                    />
                    <span className="shrink-0">
                      {now.length > 0
                        ? `${clock(now.time)} / ${clock(now.length)}`
                        : now.phase === "loading" && <span className="late">{t.loading}</span>}
                    </span>
                  </div>
                )}
                {now?.phase === "failed" && (
                  <p role="alert" className="mt-3 max-w-[34rem] font-medium text-red-800">
                    {t.playFailed}
                  </p>
                )}
                {unlocked && (
                  <label className="mt-3 inline-flex cursor-pointer items-center gap-3 py-2 font-medium">
                    <input
                      type="checkbox"
                      className="check"
                      disabled={!hydrated || saving[stop.id] !== undefined}
                      checked={been}
                      aria-label={`${name}: ${t.visited}`}
                      onChange={({ target }) => mark(stop.id, target.checked)}
                    />
                    {t.visited}
                  </label>
                )}
                {failedStop === stop.id && (
                  <p role="alert" className="mt-1 font-medium text-red-800">
                    {t.journalFailed}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
