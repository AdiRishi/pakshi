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
      <h1>{text.tip}</h1>
      <p className="intro">{text.tipIntro}</p>
      <p>{text.tipAnonymous}</p>
      <Form
        to="tips"
        button={<button>{text.tipButton}</button>}
        thanks={<p className="answer">{text.tipThanks}</p>}
      >
        {({ errors }) => (
          <>
            <label>
              {text.tipMessage}
              <textarea name="message" rows={9} required maxLength={5000} />
              {errors["message"] && <span role="alert">{errors["message"]}</span>}
            </label>
            <label>
              {text.tipPhoto}
              <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" />
              {errors["photo"] && <span role="alert">{errors["photo"]}</span>}
            </label>
            <label>
              {text.tipDocument}
              <input name="document" type="file" accept=".pdf,.doc,.docx" />
              {errors["document"] && <span role="alert">{errors["document"]}</span>}
            </label>
            <label>
              {text.tipContact}
              <input name="contact" maxLength={200} autoComplete="off" />
              {errors["contact"] && <span role="alert">{errors["contact"]}</span>}
            </label>
          </>
        )}
      </Form>
    </div>
  );
}
