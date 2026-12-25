import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, useTransition } from "react";

import { chooseByLink } from "../actions";

export const Route = createFileRoute("/letters/$token")({
  head: () => ({
    meta: [{ title: "Letters | Asha’s Music Room" }, { name: "robots", content: "noindex" }],
  }),
  component: Letters,
});

/**
 * The click in the letter is the only one. The page stops the letters from the browser, because mail
 * programs open every link in an email to check it, and would stop them for everybody.
 */
function Letters() {
  const { token } = Route.useParams();
  const choose = useServerFn(chooseByLink);
  const [wantsLetters, setWantsLetters] = useState<boolean>();
  const [choosing, startChoosing] = useTransition();

  useEffect(() => {
    choose({ data: { token, wantsLetters: false } })
      .then(() => setWantsLetters(false))
      .catch(reportError);
  }, [choose, token]);

  if (wantsLetters === undefined)
    return (
      <main className="page py-16">
        <h1>One moment</h1>
      </main>
    );
  return (
    <main className="page py-16">
      <h1>{wantsLetters ? "Good, I will write to you" : "No more letters"}</h1>
      <p className="mt-5 text-xl">
        {wantsLetters
          ? "The next one comes when I have something to say."
          : "It is done, and I am not offended. You still get emails about what you book."}
      </p>
      {!wantsLetters && (
        <button
          type="button"
          className="button-quiet mt-6"
          disabled={choosing}
          onClick={() =>
            startChoosing(async () => {
              await choose({ data: { token, wantsLetters: true } });
              setWantsLetters(true);
            })
          }
        >
          That was a mistake, write to me
        </button>
      )}
    </main>
  );
}
