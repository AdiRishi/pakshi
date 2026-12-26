import { download, type DoAction } from "@repo/ui";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { words } from "./words.ts";

/** A download leaves the label waiting for staff to print and send by hand. */
export async function printLabel(booking: string, order: string) {
  const { pdf } = await api.call("couriers.label", { id: booking });
  const bytes = Uint8Array.from(atob(pdf), (character) => character.charCodeAt(0));
  const type = "application/pdf";
  if (!navigator.pdfViewerEnabled) {
    download({ name: `label-${order}.pdf`, type, content: bytes });
    return false;
  }
  const frame = document.createElement("iframe");
  const address = URL.createObjectURL(new Blob([bytes], { type }));
  frame.dataset["label"] = "";
  frame.src = address;
  frame.ariaHidden = "true";
  // A frame that isn't shown at all doesn't print.
  frame.style.cssText =
    "position:fixed;inset:auto 0 0 auto;width:1px;height:1px;border:0;opacity:0";
  try {
    return await new Promise<boolean>((resolve, reject) => {
      frame.onerror = () => resolve(false);
      frame.onload = () => {
        const viewer = frame.contentWindow;
        if (!viewer) return resolve(false);
        try {
          viewer.addEventListener("afterprint", () => resolve(true), { once: true });
          viewer.print();
        } catch (error) {
          reject(error);
        }
      };
      document.body.append(frame);
    });
  } finally {
    frame.remove();
    URL.revokeObjectURL(address);
  }
}

/** Gives actions that print a label, once more or for the first time. */
export function usePrintLabel() {
  const text = useWords(words);
  const print = (booking: string, order: string) => async () => {
    await printLabel(booking, order);
  };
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
