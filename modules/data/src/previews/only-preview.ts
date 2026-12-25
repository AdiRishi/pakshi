import { onlyPreviewPath } from "@repo/definition";
import { cameFrom, html, returnAddress, show, type PageRoute, type Visit } from "@repo/pages";

const words = {
  en: {
    title: "This is only a preview",
    why: "What you tried doesn't work here. In a preview, nothing is saved, sent or paid.",
    back: "Go back",
  },
  fr: {
    title: "Ceci n'est qu'un aperçu",
    why: "Ce que vous avez essayé ne fonctionne pas ici. Dans un aperçu, rien n'est enregistré, envoyé ni payé.",
    back: "Retour",
  },
};

const answer = (visit: Visit) => {
  const { title, why, back } = words[visit.language.texts];
  const page = returnAddress(visit, cameFrom(visit));
  return show(visit, {
    title,
    status: 403,
    // In a frame, the page is still there around it.
    body: html`<p class="lead">${why}</p>
      ${!visit.framed && html`<p><a href="${page.href}">${back}</a></p>`}`,
  });
};

/** What a visitor sees who presses a button that would change something, in any kind of preview. */
export const onlyPreview: PageRoute<never> = { method: "GET", path: onlyPreviewPath, answer };
