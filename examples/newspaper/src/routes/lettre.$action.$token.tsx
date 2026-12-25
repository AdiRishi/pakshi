import { createFileRoute, notFound } from "@tanstack/react-router";
import { z } from "zod";

import { confirmLetter, stopLetter } from "../letter";

const actions = {
  confirmer: {
    run: confirmLetter,
    fr: "Confirmer la lettre du matin",
    en: "Confirm the morning letter",
  },
  arreter: { run: stopLetter, fr: "Ne plus recevoir la lettre", en: "Stop the letter" },
} as const;

/**
 * Mail programs open the links of an email to check them, so opening the page changes nothing. A
 * browser presses the button by itself, and the reader's click in the email is the only one.
 */
const pressButton = "document.addEventListener('DOMContentLoaded',()=>document.forms[0].submit())";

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
    scripts: [{ children: pressButton }],
  }),
  server: {
    handlers: {
      async POST({ params: { action, token } }) {
        const { language, state } = await actions[action].run(token);
        return new Response(null, {
          status: 303,
          headers: { Location: `/${language}/lettre?etat=${state}` },
        });
      },
    },
  },
  component: PressOnce,
});

function PressOnce() {
  const { fr, en } = actions[Route.useParams().action];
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
