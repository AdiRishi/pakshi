import type { ProjectGrant } from "@repo/cloud-contract";

import { inLanguages, useWords } from "../../words";

type Grant = Pick<ProjectGrant, "project" | "access"> | null;

const words = inLanguages({
  en: {
    preview: "Previews only",
    production: "Can deploy",
    all: "All sites",
    makes: (site: string) => `Makes previews of ${site}. It can't change what visitors get.`,
    deploys: (site: string) => `Makes previews of ${site}, and deploys it to production.`,
    yours: "Works on all your sites, and can do there what you can.",
    theirs: "Works on all their sites, and can do there what they can.",
  },
  fr: {
    preview: "Aperçus seulement",
    production: "Peut déployer",
    all: "Tous les sites",
    makes: (site) =>
      `Crée des aperçus de ${site}. Il ne peut pas changer ce que les visiteurs reçoivent.`,
    deploys: (site) => `Crée des aperçus de ${site}, et le met en production.`,
    yours: "Travaille sur tous vos sites, et peut y faire ce que vous pouvez.",
    theirs: "Travaille sur tous ses sites, et peut y faire ce que son rôle permet.",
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
