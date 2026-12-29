import { createFileRoute } from "@tanstack/react-router";
import { Form } from "pakshi/react";

import { pageHead } from "../heads";
import { words } from "../languages";

export const Route = createFileRoute("/$language/informer")({
  head: ({ params: { language } }) => pageHead(language, words[language].tip),
  component: Tip,
});

function Tip() {
  const { language } = Route.useParams();
  const text = words[language];
  return (
    <div className="form-page">
      <header>
        <h1>{text.tip}</h1>
        <p>{text.tipIntro}</p>
      </header>
      <p>{text.tipAnonymous}</p>
      <Form
        to="tips"
        button={<button>{text.tipButton}</button>}
        thanks={text.tipThanks}
        showThanks={(said) => <div className="answer">{said}</div>}
      >
        <label>
          {text.tipMessage}
          <textarea name="message" rows={9} required maxLength={5000} />
        </label>
        <label>
          {text.tipPhoto}
          <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" />
        </label>
        <label>
          {text.tipDocument}
          <input name="document" type="file" accept=".pdf,.doc,.docx" />
        </label>
        <label>
          {text.tipContact}
          <input name="contact" maxLength={200} autoComplete="off" />
        </label>
      </Form>
    </div>
  );
}
