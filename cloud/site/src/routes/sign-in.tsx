import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { z } from "zod";

import { SignIn } from "../blocks/sign-in";
import { openSignIn } from "../blocks/sign-in-actions";
import { Door } from "../screens/door";
import { inLanguages } from "../words";

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({ returnTo: z.string().optional() }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps: { returnTo = null } }) => openSignIn({ returnTo }),
  component: SignInPage,
});

const root = getRouteApi("__root__");

const words = inLanguages({
  en: {
    title: (consoleName: string) => `Sign in to ${consoleName}`,
    who: "Use an address from an allowed domain or the one that received the invitation.",
    anyone:
      "Use any email address. To join an organization, use the one that received the invitation.",
  },
  fr: {
    title: (consoleName) => `Connexion à ${consoleName}`,
    who: "Utilisez une adresse d'un domaine autorisé ou celle qui a reçu l'invitation.",
    anyone:
      "Utilisez l'adresse de votre choix. Pour rejoindre une organisation, utilisez celle qui a reçu l'invitation.",
  },
});

function SignInPage() {
  const { consoleName, language, isPublic } = root.useLoaderData();
  const text = words[language];
  return (
    <Door title={text.title(consoleName)} about={isPublic ? text.anyone : text.who}>
      <SignIn signIn={Route.useLoaderData()} language={language} />
    </Door>
  );
}
