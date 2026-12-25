import { getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState, useTransition } from "react";

import { practise } from "../actions";
import type { openLesson } from "../pages";

type OpenLesson = Extract<Awaited<ReturnType<typeof openLesson>>, { open: true }>;

const door = getRouteApi("__root__");
const SECONDS_BETWEEN_NOTES = 15;
const speeds = [
  { label: "Slowly", rate: 0.75 },
  { label: "As I sing it", rate: 1 },
];

export function Lesson({
  slug,
  lessonId,
  lesson: { courseId, video, subtitles, notation, track, words, seconds, done, next },
}: {
  slug: string;
  lessonId: string;
  lesson: OpenLesson;
}) {
  const { signedIn } = door.useLoaderData();
  const remember = useServerFn(practise);
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  // Each read brings a new address for the video, which would start it again while somebody watches.
  const [source] = useState(`${video.url}#t=${seconds}`);
  const lastNote = useRef(seconds);
  const player = useRef<HTMLAudioElement>(null);
  const lesson = { courseId, lessonId };

  const noteTime = (at: number) => {
    lastNote.current = at;
    remember({ data: { ...lesson, seconds: Math.floor(at) } }).catch(reportError);
  };
  const finish = () =>
    startSaving(async () => {
      await remember({ data: { ...lesson, seconds: 0, done: true } });
      await router.invalidate();
    });

  return (
    <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[3fr_2fr]">
      <div>
        {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- Shown when Asha has added subtitles. */}
        <video
          className="bg-ink aspect-video w-full rounded-lg"
          src={source}
          controls
          playsInline
          preload="metadata"
          onTimeUpdate={({ currentTarget: { currentTime } }) => {
            if (Math.abs(currentTime - lastNote.current) >= SECONDS_BETWEEN_NOTES)
              noteTime(currentTime);
          }}
          onPause={({ currentTarget }) => {
            if (!currentTarget.ended) noteTime(currentTarget.currentTime);
          }}
          onEnded={finish}
        >
          {subtitles && <track kind="captions" src={subtitles.url} label="English" srcLang="en" />}
        </video>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {done && <p className="font-semibold">Done. Sing it once more anyway.</p>}
          {signedIn && !done && (
            <button type="button" className="button-quiet" onClick={finish} disabled={saving}>
              I can sing this
            </button>
          )}
          {next && (
            <Link
              to="/courses/$slug/$lessonId"
              params={{ slug, lessonId: next.id }}
              className="button"
            >
              Next: {next.title}
            </Link>
          )}
        </div>
      </div>

      <div className="grid content-start gap-8">
        {words.length > 0 && (
          <section>
            <h2 className="mb-3 text-2xl!">The words</h2>
            <dl className="divide-ink/20 border-ink/20 divide-y border-y">
              {words.map(({ id, tamil, english, meaning }) => (
                <div key={id} className="grid grid-cols-[11fr_9fr] gap-4 py-3">
                  <dt
                    className="font-song text-floor min-w-0 text-xl font-semibold wrap-anywhere"
                    lang="ta"
                  >
                    {tamil}
                  </dt>
                  <dd className="min-w-0 wrap-anywhere">
                    {english}
                    {meaning && <span className="text-leaf block">{meaning}</span>}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        )}
        {track && (
          <section>
            <h2 className="mb-3 text-2xl!">Practise with me</h2>
            {/* oxlint-disable-next-line jsx-a11y/media-has-caption -- The words stand beside it. */}
            <audio
              ref={player}
              className="w-full"
              src={track.url}
              controls
              loop
              onPlay={() => {
                remember({ data: lesson }).catch(reportError);
              }}
            />
            <div className="mt-3 flex gap-2">
              {speeds.map(({ label, rate }) => (
                <button
                  key={label}
                  type="button"
                  className="button-quiet"
                  onClick={() => {
                    if (player.current) player.current.playbackRate = rate;
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        )}
        {notation && (
          <p>
            <a href={notation.url}>Open the notation as a PDF</a>
          </p>
        )}
      </div>
    </div>
  );
}
