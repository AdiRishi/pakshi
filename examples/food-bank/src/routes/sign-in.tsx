import { createFileRoute } from "@tanstack/react-router";
import { SignIn } from "pakshi/react";
import { z } from "zod";

import { SiteFrame } from "../components/site-frame";
import { openInfo } from "../functions/public";

export const Route = createFileRoute("/sign-in")({
  // The invitation that Studio sends links here without saying where to go afterwards.
  validateSearch: z.object({ returnTo: z.string().default("/desk") }),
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
