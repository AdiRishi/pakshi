import { createFileRoute, Link } from "@tanstack/react-router";
import { Image, useAction } from "pakshi/react";
import { useState, type ChangeEvent } from "react";
import { z } from "zod";

import { addPhoto, openPhotos } from "../calls";
import { Art } from "../components/art";
import { languages } from "../wedding";
import { words } from "../words";

const largest = 20_000_000;

export const Route = createFileRoute("/invitation/$token/photos")({
  validateSearch: z.object({
    language: z.enum(languages).optional().catch(undefined),
    cursor: z.string().optional().catch(undefined),
  }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openPhotos({ token: params.token, ...deps }),
  head: ({ loaderData }) => ({
    meta: loaderData && [{ title: words[loaderData.language].photos }],
  }),
  component: Photos,
});

function Photos() {
  const { language, mayAdd, photosFrom, photos, nextCursor } = Route.useLoaderData();
  const { token } = Route.useParams();
  const add = useAction(addPhoto);
  const say = words[language];
  const [progress, setProgress] = useState<string>();
  const [problems, setProblems] = useState<string[]>([]);

  /** One request for each photo, so that a bad connection loses one of them and not all. */
  async function addAll(files: readonly File[]) {
    for (const [index, file] of files.entries()) {
      setProgress(say.addingPhotos(index + 1, files.length));
      const failed = say.photoProblem(file.name);
      const answer = file.size > largest ? null : await add.run({ token, photo: file });
      if (answer?.ok) continue;
      const why = answer ? (answer.fields["photo"] ?? answer.message) : say.photoTooLarge;
      setProblems((before) => [...before, `${failed} ${why}`]);
      if (answer?.code === "too_many") break;
    }
  }

  function choose({ currentTarget: input }: ChangeEvent<HTMLInputElement>) {
    const files = [...(input.files ?? [])];
    input.value = "";
    setProblems([]);
    void addAll(files).finally(() => setProgress(undefined));
  }

  return (
    <main className="bg-fir flex min-h-dvh flex-col text-white">
      <header className="mx-auto grid w-full max-w-7xl grow gap-x-16 px-5 pt-5 sm:px-8 lg:grid-cols-[6fr_5fr]">
        <div className="pb-12 lg:pb-28">
          <Link
            to="/invitation/$token"
            params={{ token }}
            search={{ language }}
            className="inline-block py-2"
          >
            {say.back}
          </Link>
          <h1 className="text-petal mt-10 text-7xl sm:text-8xl lg:mt-[10vh] xl:text-9xl">
            {say.photos}
          </h1>
          <p className="mt-6 max-w-[40ch] text-xl">{say.photosAbout}</p>
          {mayAdd ? (
            <label className="bg-sun font-display text-fir mt-9 inline-block cursor-pointer rounded-full px-9 py-4 text-2xl hover:bg-white has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-white has-disabled:cursor-wait">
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
            <p className="font-display text-sun mt-8 text-3xl">{say.photosFrom(photosFrom)}</p>
          )}
          {photos.length === 0 && mayAdd && <p className="mt-6 text-xl">{say.noPhotos}</p>}
          <div role="alert">
            {problems.map((problem) => (
              <p key={problem} className="text-sun mt-3">
                {problem}
              </p>
            ))}
          </div>
        </div>
        <Art
          of="cow"
          className="h-auto w-4/5 max-w-sm self-end justify-self-center lg:w-full lg:max-w-lg"
        />
      </header>
      {photos.length > 0 && (
        <section className="cut-edge bg-petal text-fir pt-14 pb-24 lg:pt-20">
          <div className="mx-auto max-w-7xl px-5 sm:px-8">
            <div className="gap-6 sm:columns-2 lg:columns-3">
              {photos.map(({ id, photo, from }) => (
                <figure
                  key={id}
                  className="shadow-paper mb-6 break-inside-avoid rounded-xs bg-white p-3"
                >
                  <Image
                    image={photo}
                    sizes="(min-width: 64rem) 24rem, (min-width: 40rem) 45vw, 90vw"
                    className="h-auto w-full"
                  />
                  {from && (
                    <figcaption className="font-display px-1 pt-3 pb-1 text-xl">
                      {say.photoFrom(from)}
                    </figcaption>
                  )}
                </figure>
              ))}
            </div>
            {nextCursor && (
              <Link
                to="/invitation/$token/photos"
                params={{ token }}
                search={{ language, cursor: nextCursor }}
                className="font-display mt-8 inline-block py-2 text-2xl"
              >
                {say.morePhotos}
              </Link>
            )}
          </div>
        </section>
      )}
    </main>
  );
}
