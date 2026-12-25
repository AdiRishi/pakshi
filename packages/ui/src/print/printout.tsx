import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface PrintoutProps {
  /** Runs when the browser's own window for printing has closed. */
  onDone: () => void;
  children: ReactNode;
}

/** Prints what is in it instead of the page, as soon as it is there. Each `Sheet` is a page. */
export function Printout({ onDone, children }: PrintoutProps) {
  useEffect(() => {
    addEventListener("afterprint", onDone);
    return () => removeEventListener("afterprint", onDone);
  }, [onDone]);
  useEffect(() => {
    print();
  }, []);
  return createPortal(<div className="ui-printout">{children}</div>, document.body);
}

interface SheetProps {
  title: string;
  /** What stands beside the title, such as the name and the address of the shop. */
  sender?: ReactNode;
  children: ReactNode;
}

export const Sheet = ({ title, sender, children }: SheetProps) => (
  <section className="ui-sheet">
    <header className="mb-8 flex justify-between gap-8">
      <h1 className="text-xl">{title}</h1>
      {sender !== undefined && <div className="text-end">{sender}</div>}
    </header>
    {children}
  </section>
);
