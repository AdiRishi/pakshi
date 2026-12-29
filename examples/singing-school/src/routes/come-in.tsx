import { createFileRoute } from "@tanstack/react-router";

import { SignIn } from "../blocks/sign-in";
import { openSignIn } from "../blocks/sign-in-actions";
import { Entrance } from "../components/Entrance";

export const Route = createFileRoute("/come-in")({
  loader: () => openSignIn(),
  head: () => ({ meta: [{ title: "Come in | Asha’s Music Room" }] }),
  component: () => (
    <main>
      <Entrance title="Come in" picture="kolam">
        <p>Tell me your email address, and I send you a code. No password to forget.</p>
      </Entrance>
      <div className="page grid gap-x-16 gap-y-10 py-12 lg:grid-cols-[32rem_1fr]">
        <div className="panel w-full max-w-lg">
          <SignIn signIn={Route.useLoaderData()} />
        </div>
        <p className="text-xl">
          Is it for your child? Use your own address. You book and pay, and you say who comes.
        </p>
      </div>
    </main>
  ),
});
