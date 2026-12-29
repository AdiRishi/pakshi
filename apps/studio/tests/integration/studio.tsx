import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

import { placeForm } from "@repo/addresses/world";
import { readerOf } from "@repo/definition/texts";
import { render } from "@testing-library/react";
import { onTestFinished, vi } from "vitest";

import type { Answer, Call, Question } from "../../src/api.ts";
import { App } from "../../src/app.tsx";
import { startTranslations } from "../../src/i18n/index.ts";

Object.assign(navigator, { locks });
await startTranslations();

export const member: Answer<"staff.me"> = {
  id: "mira",
  name: "Mira",
  email: "mira@example.test",
  role: { id: "office", label: "Office" },
  permissions: [],
  getsEmails: false,
  language: "en",
  hasAuthenticator: true,
  isDeveloper: false,
  isLooking: false,
  mustConnect: false,
  needsAuthenticator: false,
};

export const site: Answer<"studio.open"> = {
  name: "Tea shop",
  address: "https://tea.example.test",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  collections: [],
  accounts: null,
  payments: false,
  currencies: [],
  invoices: false,
  webhooks: false,
  tax: null,
  shop: { currency: "GBP", deliverTo: ["GB"], hasCouriers: false },
  menus: [],
  reports: [],
  pages: [],
  tiles: [],
  names: {},
  menu: null,
  opensOn: null,
  replace: [],
};

export type StaffRequest<Operation extends Call> = {
  [Name in Operation]: { call: Name; input: Question<Name> };
}[Operation];

export function answerStaff<Operation extends Call>(
  answer: (request: StaffRequest<Operation>) => Response | Promise<Response>,
) {
  vi.stubGlobal("fetch", async (path: string, init: RequestInit) => {
    if (path.startsWith("/pakshi/addresses/")) {
      const url = new URL(path, location.href);
      const country = url.pathname.split("/").at(-1) ?? "";
      return Response.json(
        placeForm(country, readerOf(url.searchParams.get("language") ?? "en", {})),
      );
    }
    if (typeof init.body !== "string") throw new Error("Expected a staff call");
    return answer(JSON.parse(init.body));
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  });
}

export function renderStudio<Operation extends Call>(
  path: string,
  answer: (request: StaffRequest<Operation>) => Response | Promise<Response>,
) {
  answerStaff(answer);
  history.replaceState(null, "", `/studio/${path}`);
  render(<App />);
}
