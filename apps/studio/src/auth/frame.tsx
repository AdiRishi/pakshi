import type { ReactNode } from "react";

import mark from "../assets/pakshi.svg?inline";
import { LanguageSwitch } from "../components/language.tsx";

export function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <div className="relative isolate grid min-h-dvh p-2 lg:grid-cols-[minmax(30rem,5fr)_7fr]">
      <main className="flex flex-col rounded-xl bg-white p-6 sm:p-10">
        <div className="flex items-center gap-2.5">
          <img src={mark} alt="" className="size-8" />
          <span className="text-base font-semibold tracking-tight">Pakshi Studio</span>
        </div>
        <div className="mx-auto my-auto w-full max-w-sm py-12">{children}</div>
        <LanguageSwitch />
      </main>
      <Plumage />
    </div>
  );
}

/** The logo's wing and breast, enlarged until they read as plain curves. */
function Plumage() {
  return (
    <svg
      aria-hidden
      viewBox="330 540 640 520"
      preserveAspectRatio="xMidYMid slice"
      className="fixed inset-y-0 right-0 -z-10 hidden h-dvh w-3/5 lg:block"
    >
      <path
        className="fill-mint"
        d="M892 432c-52 48-97 98-97 151 0 67 72 107 72 204 0 143-117 266-317 266-50 0-110-10-158-30L405 550Z"
      />
      <path
        className="fill-river-hover"
        d="M157 1060c3-300 113-470 248-510 115-35 245-20 346-74-41 44-91 79-157 94 66 30 115 80 115 147 0 163-229 338-552 343Z"
      />
    </svg>
  );
}
