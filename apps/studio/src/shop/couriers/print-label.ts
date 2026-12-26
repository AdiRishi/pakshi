import { download, type DoAction } from "@repo/ui";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { words } from "./words.ts";

/** Opens the window for printing. It stays until the next label, because nothing says when it is over. */
function printPdf(pdf: Uint8Array<ArrayBuffer>, name: string) {
  const type = "application/pdf";
  if (!navigator.pdfViewerEnabled) return download({ name, type, content: pdf });
  document.querySelector("iframe[data-label]")?.remove();
  const frame = document.createElement("iframe");
  const address = URL.createObjectURL(new Blob([pdf], { type }));
  frame.dataset["label"] = "";
  frame.src = address;
  frame.ariaHidden = "true";
  // A frame that isn't shown at all doesn't print.
  frame.style.cssText =
    "position:fixed;inset:auto 0 0 auto;width:1px;height:1px;border:0;opacity:0";
  frame.addEventListener("load", () => {
    frame.contentWindow?.print();
    URL.revokeObjectURL(address);
  });
  document.body.append(frame);
}

/** Loads the label of a booking, and gives a function that prints it. */
export async function loadLabel(booking: string, order: string) {
  const { pdf } = await api.call("couriers.label", { id: booking });
  const bytes = Uint8Array.from(atob(pdf), (character) => character.charCodeAt(0));
  return () => printPdf(bytes, `label-${order}.pdf`);
}

/** Gives actions that print a label, once more or for the first time. */
export function usePrintLabel() {
  const text = useWords(words);
  const print = (booking: string, order: string) => async () => (await loadLabel(booking, order))();
  return {
    first: (booking: string, order: string): DoAction => ({
      label: text.print,
      onAction: print(booking, order),
    }),
    again: (booking: string, order: string): DoAction => ({
      label: text.printAgain,
      onAction: print(booking, order),
    }),
  };
}
