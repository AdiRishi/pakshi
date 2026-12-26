import { createFileRoute, Link } from "@tanstack/react-router";
import type { FileValue } from "pakshi";
import { ActionForm } from "pakshi/react";

import { send } from "../actions";
import { Problem, WhoComes } from "../components/forms";
import { Recorder } from "../components/Recorder";
import { openHomework } from "../pages";

export const Route = createFileRoute("/homework")({
  loader: () => openHomework(),
  head: () => ({ meta: [{ title: "Homework | Asha’s Music Room" }] }),
  component: Homework,
});

function Homework() {
  const { names, isStudent, homework } = Route.useLoaderData();
  return (
    <main className="page py-12">
      <h1>Homework</h1>
      <p className="mt-5 text-xl">
        Sing, press send, go and have your coffee. I listen and answer, with words or with a
        recording.
      </p>
      <p className="mt-3">
        Only you and I can hear it. After a year I delete it.{" "}
        <Link to="/promises">How I keep it safe</Link>
      </p>
      <div className="mt-10 grid gap-12 lg:grid-cols-[2fr_3fr]">
        {isStudent ? (
          <NewHomework names={names} />
        ) : (
          <p className="bg-wall self-start rounded-lg p-6">
            Homework is for my students. <Link to="/classes">Book a class</Link> or{" "}
            <Link to="/courses">start a course</Link>, and this page is yours too.
          </p>
        )}
        <section>
          <h2>What you have sent</h2>
          {homework.length ? (
            <ol className="divide-ink/20 border-ink/20 mt-4 divide-y border-y">
              {homework.map(({ id, sent, who, note, recording, answer, answerRecording }) => (
                <li key={id} className="grid gap-3 py-6">
                  <h3>
                    {who}, {sent}
                  </h3>
                  {note && <p className="whitespace-pre-line">{note}</p>}
                  <Listen file={recording} />
                  {answer || answerRecording ? (
                    <div className="bg-sun/50 grid gap-3 rounded-lg p-4">
                      <p className="font-semibold">Asha says</p>
                      {answer && <p className="whitespace-pre-line">{answer}</p>}
                      {answerRecording && <Listen file={answerRecording} />}
                    </div>
                  ) : (
                    <p className="text-leaf">I haven’t listened yet. I will.</p>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3">Nothing yet. It doesn’t have to be perfect. It has to be loud.</p>
          )}
        </section>
      </div>
    </main>
  );
}

/* oxlint-disable jsx-a11y/media-has-caption -- Nobody writes subtitles for homework. */
const Listen = ({ file: { url, type } }: { file: FileValue }) =>
  type.startsWith("video/") ? (
    <video src={url} controls playsInline className="max-h-80 rounded-lg" />
  ) : (
    <audio src={url} controls className="w-full" />
  );
/* oxlint-enable jsx-a11y/media-has-caption */

function NewHomework({ names }: { names: string[] }) {
  return (
    <ActionForm action={send} className="bg-wall grid gap-5 self-start rounded-lg p-5">
      {(form) => (
        <>
          <WhoComes {...form.field("who")} names={names} label="Who is singing?" />
          <Recorder {...form.field("recording")} accept="audio/*,video/mp4,video/quicktime" />
          <label className="block">
            <span className="font-semibold">Anything I should listen for?</span>
            <textarea {...form.field("note")} rows={3} />
          </label>
          <button className="button" disabled={form.pending}>
            {form.pending ? "Sending" : "Send it to Asha"}
          </button>
          <Problem>{form.refused?.message ?? form.errors.recording}</Problem>
        </>
      )}
    </ActionForm>
  );
}
