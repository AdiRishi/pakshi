import { placeForm } from "@repo/addresses/world";
import { readerOf } from "@repo/definition/texts";
import { english, UiProvider } from "@repo/ui";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { onTestFinished, vi } from "vitest";

export async function loadPlaceForm(country: string) {
  const form = placeForm(country, readerOf("en-GB", {}));
  if (!form) throw new Error(`There is no country ${country}.`);
  return form;
}

/** Shows something as an app would, in English and on the clock of India. */
export const show = (content: ReactNode, load = loadPlaceForm) =>
  render(content, {
    wrapper: ({ children }) => (
      <UiProvider
        language="en-GB"
        timeZone="Asia/Kolkata"
        texts={english}
        explain={({ message }) => message}
        loadPlaceForm={load}
      >
        {children}
      </UiProvider>
    ),
  });

export function controlTimeouts() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(async () => {
    // jsdom schedules animation frames with timeouts shared across tests.
    try {
      await vi.runOnlyPendingTimersAsync();
    } finally {
      vi.useRealTimers();
    }
  });
}

export const settle = () => act(async () => {});

export async function press(
  name: string | RegExp,
  {
    role = "button",
    shiftKey,
  }: { role?: "button" | "checkbox" | "menuitem"; shiftKey?: boolean } = {},
) {
  fireEvent.click(screen.getByRole(role, { name }), { shiftKey });
  await settle();
}

export async function type(label: string, value: string) {
  const field = screen.getByLabelText(label);
  act(() => field.focus());
  fireEvent.input(field, { target: { value } });
  act(() => field.blur());
  await settle();
}
