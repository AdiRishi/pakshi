import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { api } from "../api.ts";
import { LanguageSwitch } from "./language-switch.tsx";

interface SignInFrameProps {
  title: string;
  why?: ReactNode;
  children: ReactNode;
}

const siteNameQuery = queryOptions({
  queryKey: ["sign_in.read_site"],
  queryFn: () => api.signIn("sign_in.read_site", {}),
  staleTime: Infinity,
});

/** Every page that somebody sees before they are in Studio. */
export function SignInFrame({ title, why, children }: SignInFrameProps) {
  const { data: site } = useQuery(siteNameQuery);
  return (
    <div className="grid min-h-dvh grid-rows-[1fr_auto] px-4">
      <title>{site ? `${title}, ${site.name}` : title}</title>
      <main className="mx-auto flex w-full max-w-80 flex-col justify-center py-12">
        <p className="min-h-5 font-semibold wrap-anywhere">{site?.name}</p>
        <h1 className="mt-6 text-xl">{title}</h1>
        {why !== undefined && <p className="text-muted-foreground mt-1 text-pretty">{why}</p>}
        <div className="mt-5 grid gap-4 [&_button[type=submit]]:w-full">{children}</div>
      </main>
      <footer className="mx-auto w-full max-w-80 py-4">
        <LanguageSwitch />
      </footer>
    </div>
  );
}
