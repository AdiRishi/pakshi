import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { z } from "zod";

import { SignIn } from "../blocks/sign-in";
import { openSignIn } from "../blocks/sign-in-actions";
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
    who: "Sign in with your address there, or with the one that got an invitation.",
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
    <main className="mx-auto grid max-w-md gap-6 px-4 py-16">
      <header className="grid gap-2">
        <img src="/pakshi.svg" alt="" className="size-9" />
        <h1 className="text-xl">{text.title(organization)}</h1>
        <p className="text-muted-foreground">{text.who}</p>
      </header>
      <SignIn signIn={Route.useLoaderData()} language={language} />
    </main>
  );
}
