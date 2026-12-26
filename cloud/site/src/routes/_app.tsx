import { createFileRoute, Outlet } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { openFrame } from "../pages/frame";
import { Frame } from "../screens/frame/frame";
import { Broken, NotHere } from "../screens/frame/page";
import { Provider } from "../screens/frame/provider";

/** Everything behind the sign-in. The browser draws it, on the clock of whoever reads it. */
export const Route = createFileRoute("/_app")({
  ssr: false,
  loader: () => openFrame(),
  component: () => (
    <Framed>
      <Outlet />
    </Framed>
  ),
  // These stand in place of the component above, so they bring the frame along.
  notFoundComponent: () => (
    <Framed>
      <NotHere />
    </Framed>
  ),
  errorComponent: () => (
    <Framed>
      <Broken />
    </Framed>
  ),
});

function Framed({ children }: { readonly children: ReactNode }) {
  // There is none if the frame itself couldn't be loaded.
  const language = Route.useLoaderData({ select: (found) => found?.language ?? null });
  return (
    <Provider language={language ?? "en"}>
      {language === null ? children : <Frame>{children}</Frame>}
    </Provider>
  );
}
