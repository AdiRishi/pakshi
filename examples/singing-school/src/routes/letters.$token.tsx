import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, useTransition } from "react";

import { chooseByLink } from "../actions";
import { chooseLetters } from "../letters";
import { openLetterLink } from "../pages";

export const Route = createFileRoute("/letters/$token")({
  server: {
    handlers: {
      /** The button that Gmail and others show beside the letter. They have no page to show. */
      async POST({ params }) {
        const found = await chooseLetters(params.token, false);
        return new Response(found ? "No more letters." : "Not found", {
          status: found ? 200 : 404,
        });
      },
    },
  },
  loader: ({ params }) => openLetterLink({ data: params }),
  head: () => ({
    meta: [{ title: "Letters | Asha’s Music Room" }, { name: "robots", content: "noindex" }],
  }),
  component: Letters,
});

/** Opening the page changes nothing, because mail programs open every link to check it. */
function Letters() {
  const { token } = Route.useParams();
  const choose = useServerFn(chooseByLink);
  const [stopped, setStopped] = useState(false);
  const [choosing, startChoosing] = useTransition();
  return (
    <main className="page py-16">
      <h1>{stopped ? "No more letters" : "Shall I stop writing to you?"}</h1>
      <p className="mt-5 text-xl">
        {stopped
          ? "It is done, and I am not offended."
          : "I write only now and then, when I have something to say."}{" "}
        You still get emails about what you book.
      </p>
      <button
        type="button"
        className={`${stopped ? "button-quiet" : "button"} mt-6`}
        disabled={choosing}
        onClick={() =>
          startChoosing(async () => {
            await choose({ data: { token, wantsLetters: stopped } });
            setStopped(!stopped);
          })
        }
      >
        {stopped ? "That was a mistake, write to me" : "No more letters, please"}
      </button>
    </main>
  );
}
