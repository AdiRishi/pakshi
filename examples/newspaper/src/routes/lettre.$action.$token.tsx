import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";

import { confirmLetter, stopLetter } from "../letter";

const buttons = {
  confirmer: { fr: "Confirmer la lettre du matin", en: "Confirm the morning letter" },
  arreter: { fr: "Ne plus recevoir la lettre", en: "Stop the letter" },
};

export const Route = createFileRoute("/lettre/$action/$token")({
  params: {
    parse: ({ action, token }) => {
      const known = z.enum(["confirmer", "arreter"]).safeParse(action);
      if (!known.success) throw notFound();
      return { action: known.data, token };
    },
  },
  head: () => ({
    meta: [
      { title: "La lettre du matin | La Vigie" },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  server: {
    handlers: {
      async POST({ request, params: { action, token } }) {
        const change = action === "confirmer" ? confirmLetter : stopLetter;
        const { language, state } = await change(token);
        // Gmail and others send this for their own button. They don't follow a redirect.
        if ((await request.formData()).has("List-Unsubscribe")) return new Response(state);
        return new Response(null, {
          status: 303,
          headers: { Location: `/${language}/lettre?etat=${state}` },
        });
      },
    },
  },
  component: LetterLink,
});

/** Mail programs open the links of an email to check them, so opening the page changes nothing. */
function LetterLink() {
  const { fr, en } = buttons[Route.useParams().action];
  return (
    <main className="notice">
      <h1>La Vigie</h1>
      <form method="post">
        <button>
          {fr} / <span lang="en">{en}</span>
        </button>
      </form>
    </main>
  );
}
