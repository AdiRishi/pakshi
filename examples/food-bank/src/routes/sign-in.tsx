import { createFileRoute } from "@tanstack/react-router";

import { SignIn } from "../blocks/sign-in";
import { openSignIn } from "../blocks/sign-in-actions";
import { SiteFrame } from "../components/site-frame";
import { openInfo } from "../functions/public";

export const Route = createFileRoute("/sign-in")({
  validateSearch: (search: { returnTo?: string }) => search,
  loaderDeps: ({ search: { returnTo } }) => ({ returnTo }),
  loader: async ({ deps }) => {
    const [signIn, info] = await Promise.all([openSignIn(deps), openInfo()]);
    return { signIn, info };
  },
  head: () => ({ meta: [{ title: "Sign in: Tamar Valley Food Bank" }] }),
  component: SignInPage,
});

function SignInPage() {
  const { signIn, info } = Route.useLoaderData();
  return (
    <SiteFrame info={info}>
      <div className="mx-auto grid max-w-md gap-6 px-4 pt-8 sm:pt-14">
        <h1 className="text-5xl">Sign in</h1>
        <SignIn signIn={signIn} />
      </div>
    </SiteFrame>
  );
}
