import "@repo/ui/test-setup";
import { locks } from "node:worker_threads";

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

export function renderStudio<Operation extends Call>(
  path: string,
  answer: (request: StaffRequest<Operation>) => Response | Promise<Response>,
) {
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    if (typeof init.body !== "string") throw new Error("Expected a staff call");
    return answer(JSON.parse(init.body));
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
    sessionStorage.clear();
  });
  history.replaceState(null, "", `/studio/${path}`);
  render(<App />);
}
