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
    title: (organization: string) => `The sites of ${organization}`,
    who: "Sign in with your address there, or with the one that got the invitation.",
  },
  fr: {
    title: (organization) => `Les sites de ${organization}`,
    who: "Connectez-vous avec votre adresse là-bas, ou avec celle qui a reçu une invitation.",
  },
});

function SignInPage() {
  const { organization, language } = root.useLoaderData();
  const text = words[language];
  return (
    <Door title={text.title(organization)} about={text.who}>
      <SignIn signIn={Route.useLoaderData()} language={language} />
    </Door>
  );
}
