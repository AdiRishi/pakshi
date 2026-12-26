import { createFileRoute } from "@tanstack/react-router";

import { openFrame } from "../pages/frame";
import { Frame } from "../screens/frame/frame";
import { Broken, NotHere } from "../screens/frame/page";
import { Provider } from "../screens/frame/provider";

/** Everything behind the sign-in. The browser draws it, on the clock of whoever reads it. */
export const Route = createFileRoute("/_app")({
  ssr: false,
  loader: () => openFrame(),
  component: () => {
    const { language } = Route.useLoaderData();
    return (
      <Provider language={language}>
        <Frame />
      </Provider>
    );
  },
  notFoundComponent: NotHere,
  errorComponent: Broken,
});
