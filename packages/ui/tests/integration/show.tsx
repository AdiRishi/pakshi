import { placeForm } from "@repo/addresses/world";
import { readerOf } from "@repo/definition/texts";
import { english, UiProvider } from "@repo/ui";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";

export async function loadPlaceForm(country: string) {
  const form = placeForm(country, readerOf("en-GB", {}));
  if (!form) throw new Error(`There is no country ${country}.`);
  return form;
}

/** Shows something as an app would, in English and on the clock of India. */
function App({ children }: { children: ReactNode }) {
  return (
    <UiProvider
      language="en-GB"
      timeZone="Asia/Kolkata"
      texts={english}
      explain={({ message }) => message}
      loadPlaceForm={loadPlaceForm}
    >
      {children}
    </UiProvider>
  );
}

export const show = (children: ReactNode) => render(children, { wrapper: App });

/** Lets promises and the short waits of the components end. */
export const settle = (time = 0) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, time)));

export async function press(name: string | RegExp, options?: { shiftKey: boolean }) {
  const [element] = [
    ...screen.queryAllByRole("button", { name }),
    ...screen.queryAllByRole("checkbox", { name }),
    ...screen.queryAllByRole("menuitem", { name }),
  ];
  if (!element) throw new Error(`Nothing to press is called ${String(name)}`);
  fireEvent.click(element, options);
  await settle();
}

export async function type(label: string, value: string) {
  const field = screen.getByLabelText(label);
  fireEvent.focus(field);
  fireEvent.input(field, { target: { value } });
  fireEvent.blur(field);
  await settle();
}
