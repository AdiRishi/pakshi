import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { SignIn } from "../blocks/sign-in";
import { openSignIn } from "../blocks/sign-in-actions";

export const Route = createFileRoute("/come-in")({
  validateSearch: z.object({ returnTo: z.string().optional() }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => openSignIn(deps),
  head: () => ({ meta: [{ title: "Come in | Asha’s Music Room" }] }),
  component: () => (
    <main className="page grid gap-x-12 gap-y-8 py-12 lg:grid-cols-2">
      <div>
        <h1>Come in</h1>
        <p className="mt-5 text-xl">
          Tell me your email address, and I send you a code. No password to forget.
        </p>
        <p className="mt-3">
          Is it for your child? Use your own address. You book and pay, and you say who comes.
        </p>
      </div>
      <SignIn signIn={Route.useLoaderData()} />
    </main>
  ),
});
