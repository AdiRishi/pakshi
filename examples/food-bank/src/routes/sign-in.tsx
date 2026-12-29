import { createFileRoute, Link } from "@tanstack/react-router";

import { SignIn } from "../blocks/sign-in";
import { openSignIn } from "../blocks/sign-in-actions";
import { SiteFrame } from "../components/site-frame";
import { openInfo } from "../functions/public";

export const Route = createFileRoute("/sign-in")({
  loader: async () => {
    const [signIn, info] = await Promise.all([openSignIn(), openInfo()]);
    return { signIn, info };
  },
  head: () => ({ meta: [{ title: "Sign in: Tamar Valley Food Bank" }] }),
  component: SignInPage,
});

function SignInPage() {
  const { signIn, info } = Route.useLoaderData();
  return (
    <SiteFrame info={info}>
      <div className="bg-custard -mb-20 pt-8 pb-28 sm:pt-14">
        <div className="mx-auto grid max-w-5xl gap-x-16 gap-y-8 px-4 sm:px-8 md:grid-cols-2">
          <div>
            <h1 className="text-6xl sm:text-7xl">Sign in</h1>
            <p className="mt-5 text-xl">
              For our volunteers, and for the schools, doctors and council teams who send families
              to us.
            </p>
            <p className="mt-3 text-xl">
              Do you need food? You don’t need an account.{" "}
              <Link to="/" hash="get-food" className="link">
                See how to get a parcel
              </Link>
            </p>
          </div>
          <div className="rounded-lg bg-white p-6 sm:p-8">
            <SignIn signIn={signIn} />
          </div>
        </div>
      </div>
    </SiteFrame>
  );
}
