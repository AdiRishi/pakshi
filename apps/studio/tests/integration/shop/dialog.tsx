import { english, UiProvider } from "@repo/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";

import { loadPlaceForm } from "../../../src/api.ts";
import { MeProvider } from "../../../src/shell/me.ts";
import { SiteProvider } from "../../../src/shell/site.ts";
import { member, site } from "../studio.tsx";

export function renderOrderDialog(dialog: ReactNode, permissions: typeof member.permissions) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <UiProvider
        language="en-GB"
        timeZone={site.timeZone}
        texts={english}
        explain={(error) => error.message}
        loadPlaceForm={loadPlaceForm}
      >
        <SiteProvider value={site}>
          <MeProvider value={{ ...member, permissions }}>{dialog}</MeProvider>
        </SiteProvider>
      </UiProvider>
    </QueryClientProvider>,
  );
}
