import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Image } from "pakshi/react";
import { useState, type ChangeEvent } from "react";
import { z } from "zod";

import { addPhoto, openPhotos } from "../calls";
import { Garland } from "../components/art";
import { languages } from "../wedding";
import { words } from "../words";

const largest = 20_000_000;

export const Route = createFileRoute("/invitation/$token/photos")({
  validateSearch: z.object({
    language: z.enum(languages).optional().catch(undefined),
    cursor: z.string().optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openPhotos({ data: { token: params.token, ...deps } }),
  head: ({ loaderData }) => ({
    meta: loaderData && [{ title: words[loaderData.language].photos }],
  }),
  component: Photos,
});

function Photos() {
  const { language, mayAdd, photosFrom, photos, nextCursor } = Route.useLoaderData();
  const { token } = Route.useParams();
  const router = useRouter();
  const add = useServerFn(addPhoto);
  const say = words[language];
  const [progress, setProgress] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);

  /** One request for each photo, so that a bad connection loses one of them and not all. */
  async function addAll(files: readonly File[]) {
    for (const [index, file] of files.entries()) {
      setProgress(say.addingPhotos(index + 1, files.length));
      const problem = await addOne(file);
      if (problem) setProblems((before) => [...before, problem]);
      if (problem === say.photoLimit) break;
    }
    await router.invalidate({ sync: true });
  }

  async function addOne(photo: File) {
    const failed = say.photoProblem(photo.name);
    if (photo.size > largest) return `${failed} ${say.photoTooLarge}`;
    const data = new FormData();
    data.set("token", token);
    data.set("photo", photo);
    const result = await add({ data }).catch(() => "refused" as const);
    return { saved: undefined, tooMany: say.photoLimit, refused: failed }[result];
  }

  function choose({ currentTarget: input }: ChangeEvent<HTMLInputElement>) {
    const files = [...(input.files ?? [])];
    input.value = "";
    setProblems([]);
    addAll(files)
      .catch(() => setProblems((before) => [...before, say.problems.offline]))
      .finally(() => setProgress(undefined));
  }

  return (
    <main className="bg-plum min-h-dvh pb-24 text-white">
      <header className="relative">
        <Garland />
        <div className="relative mx-auto max-w-6xl px-5 pt-28 sm:pt-32">
          <Link
            to="/invitation/$token"
            params={{ token }}
            search={{ language }}
            className="inline-block py-2"
          >
            {say.back}
          </Link>
          <h1 className="mt-6 text-5xl sm:text-7xl">{say.photos}</h1>
          <p className="mt-4 max-w-[50ch] text-xl">{say.photosAbout}</p>
          {mayAdd ? (
            <label className="bg-sun font-display text-plum mt-8 inline-block cursor-pointer rounded-2xl px-8 py-4 text-2xl has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-disabled:cursor-wait">
              {progress ?? say.addPhotos}
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                disabled={progress !== undefined}
                onChange={choose}
                className="sr-only"
              />
            </label>
          ) : (
            <p className="font-display text-sun mt-6 text-2xl">{say.photosFrom(photosFrom)}</p>
          )}
          <div role="alert">
            {problems.map((problem) => (
              <p key={problem} className="text-sun mt-3">
                {problem}
              </p>
            ))}
          </div>
        </div>
      </header>
      <div className="mx-auto max-w-6xl px-5 pt-12">
        {photos.length === 0 && mayAdd && <p className="text-xl">{say.noPhotos}</p>}
        <div className="gap-5 sm:columns-2 lg:columns-3">
          {photos.map(({ id, photo, from }) => (
            <figure key={id} className="mb-5 break-inside-avoid">
              <Image
                image={photo}
                sizes="(min-width: 64rem) 22rem, (min-width: 40rem) 45vw, 90vw"
                className="h-auto w-full rounded-lg"
              />
              {from && <figcaption className="mt-1">{say.photoFrom(from)}</figcaption>}
            </figure>
          ))}
        </div>
        {nextCursor && (
          <Link
            to="/invitation/$token/photos"
            params={{ token }}
            search={{ language, cursor: nextCursor }}
            className="mt-6 inline-block py-2 text-xl"
          >
            {say.morePhotos}
          </Link>
        )}
      </div>
    </main>
  );
}
