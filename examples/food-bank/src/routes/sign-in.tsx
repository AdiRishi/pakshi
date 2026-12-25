import { createFileRoute } from "@tanstack/react-router";
import { SignIn } from "pakshi/react";

import { SiteFrame } from "../components/site-frame";
import { openInfo } from "../functions/public";

export const Route = createFileRoute("/sign-in")({
  loader: () => openInfo(),
  head: () => ({ meta: [{ title: "Sign in: Tamar Valley Food Bank" }] }),
  component: () => (
    <SiteFrame info={Route.useLoaderData()}>
      <div className="mx-auto max-w-md px-4 pt-8 sm:pt-14">
        <SignIn />
      </div>
    </SiteFrame>
  ),
});
