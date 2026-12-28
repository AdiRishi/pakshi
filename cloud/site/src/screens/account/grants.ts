import type { ProjectGrant } from "@repo/cloud-contract";

import { inLanguages, useWords } from "../../words";

type Grant = Pick<ProjectGrant, "project" | "access"> | null;

const words = inLanguages({
  en: {
    preview: "Previews only",
    production: "Can deploy",
    all: "All sites",
    makes: (site: string) => `Can create previews of ${site}. Can't deploy to production.`,
    deploys: (site: string) =>
      `Can create previews of ${site} and deploy it to production. Can't roll back releases.`,
    yours: "Has the same access to your sites as you.",
    theirs: "Has the same access to sites as this person.",
  },
  fr: {
    preview: "Aperçus seulement",
    production: "Peut déployer",
    all: "Tous les sites",
    makes: (site) => `Peut créer des aperçus de ${site}. Ne peut pas mettre en production.`,
    deploys: (site) =>
      `Peut créer des aperçus de ${site} et le mettre en production. Ne peut pas revenir à une version précédente.`,
    yours: "A le même accès à vos sites que vous.",
    theirs: "A le même accès aux sites que cette personne.",
  },
});

/** What the login of a computer lets it do, for its owner and for somebody who looks after them. */
export function useGrantWords() {
  const text = useWords(words);
  return (grant: Grant) => {
    if (!grant) return { label: text.all, yours: text.yours, theirs: text.theirs };
    const line = (grant.access === "preview" ? text.makes : text.deploys)(grant.project);
    return { label: text[grant.access], yours: line, theirs: line };
  };
}
