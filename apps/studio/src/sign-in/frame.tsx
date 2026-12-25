import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { api } from "../api.ts";
import mark from "../assets/pakshi.svg?inline";
import { LanguageSwitch } from "../components/language.tsx";

interface SignInFrameProps {
  title: string;
  help?: ReactNode;
  children: ReactNode;
}

const siteNameQuery = queryOptions({
  queryKey: ["sign_in.read_site"],
  queryFn: () => api.signIn("sign_in.read_site", {}),
  staleTime: Infinity,
});

/** Every page that somebody sees before they are in Studio. */
export function SignInFrame({ title, help, children }: SignInFrameProps) {
  const { data: site } = useQuery(siteNameQuery);
  return (
    <div className="on-rail bg-rail grid min-h-dvh grid-rows-[1fr_auto] lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:grid-rows-1">
      <title>{site ? `${title}, ${site.name}` : title}</title>
      <main className="bg-paper text-ink flex flex-col justify-center rounded-b-3xl px-6 py-12 lg:order-2 lg:rounded-none lg:px-16">
        <div className="mx-auto w-full max-w-sm lg:mx-0">
          <img src={mark} alt="" className="mb-8 size-12 rounded-xl lg:hidden" />
          <p className="text-muted mb-1 min-h-7 text-lg font-semibold wrap-anywhere">
            {site?.name}
          </p>
          <h1 className="text-3xl">{title}</h1>
          {help && <div className="text-muted mt-2 text-pretty">{help}</div>}
          {children}
        </div>
      </main>
      <div className="text-rail-muted flex items-center justify-between px-6 py-4 lg:flex-col lg:items-start lg:p-10">
        <img src={mark} alt="Pakshi" className="hidden size-16 rounded-2xl lg:block" />
        <LanguageSwitch />
      </div>
    </div>
  );
}
