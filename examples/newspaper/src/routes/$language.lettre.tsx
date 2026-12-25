import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { pageHead } from "../heads";
import { languages, words } from "../languages";
import { askForLetter } from "../letter";

const signUp = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  letter: z.enum(languages),
});

export const Route = createFileRoute("/$language/lettre")({
  validateSearch: z.object({
    etat: z
      .enum(["demandee", "attendre", "incomplete", "confirmee", "arretee", "inconnue"])
      .optional()
      .catch(undefined),
  }),
  head: ({ params: { language } }) => pageHead(language, words[language].letter),
  server: {
    handlers: {
      async POST({ request, params }) {
        const form = signUp.safeParse(Object.fromEntries(await request.formData()));
        const state = form.success
          ? await askForLetter(form.data.email, form.data.letter)
          : "incomplete";
        return new Response(null, {
          status: 303,
          headers: { Location: `/${params.language}/lettre?etat=${state}` },
        });
      },
    },
  },
  component: Letter,
});

function Letter() {
  const { language } = Route.useParams();
  const { etat } = Route.useSearch();
  const text = words[language];
  return (
    <div className="form-page">
      <h1>{text.letter}</h1>
      {etat && <output className="answer">{text.letterStates[etat]}</output>}
      <p className="intro">{text.letterIntro}</p>
      <form method="post">
        <label>
          {text.email}
          <input name="email" type="email" autoComplete="email" required maxLength={200} />
        </label>
        <fieldset>
          <legend>{text.letterIn}</legend>
          <label>
            <input type="radio" name="letter" value="fr" defaultChecked={language === "fr"} />{" "}
            Français
          </label>
          <label>
            <input type="radio" name="letter" value="en" defaultChecked={language === "en"} />{" "}
            English
          </label>
        </fieldset>
        <button>{text.letterButton}</button>
      </form>
    </div>
  );
}
