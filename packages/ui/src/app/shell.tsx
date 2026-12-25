import {
  Drawer,
  DrawerBackdrop,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import { renderElement } from "@ui-sdk/react/primitive";
import { Menu } from "lucide-react";
import { Fragment, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";

import { useUi } from "./context.ts";

export interface Place {
  readonly label: string;
  /** Says itself whether it is open, with `aria-current="page"`. */
  readonly link: ReactElement;
  readonly icon?: ReactNode;
  /** How much waits there, such as orders to send. */
  readonly count?: number;
}

interface ShellProps {
  /** The name of the site, or its logo. */
  brand: ReactNode;
  /** Such as `CommandPalette`. */
  search?: ReactNode;
  /** The groups of the menu. The first one has no title. */
  menu: readonly { readonly title?: string; readonly places: readonly Place[] }[];
  /** What is about the reader, at the bottom of the menu. */
  account?: ReactNode;
  children: ReactNode;
}

const wide = () => matchMedia("(width >= 48rem)");
const onWidth = (listener: () => void) => {
  const query = wide();
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};

/** The frame around every page: the menu beside it, or behind a button on a phone. */
export function Shell({ brand, search, menu, account, children }: ShellProps) {
  const { texts } = useUi();
  const [isOpen, setIsOpen] = useState(false);
  // It is there once, because it listens for a key.
  const isWide = useSyncExternalStore(
    onWidth,
    () => wide().matches,
    () => true,
  );
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[14.5rem_minmax(0,1fr)] print:block">
      <a
        href="#content"
        className="bg-background sr-only z-50 p-3 focus:not-sr-only focus:absolute focus:start-2 focus:top-2"
      >
        {texts.shell.skip}
      </a>
      <header className="border-border sticky top-0 hidden h-dvh flex-col gap-4 overflow-y-auto border-e p-3 md:flex print:hidden">
        <div className="px-2 pt-1 font-semibold">{brand}</div>
        {isWide && search}
        <Places menu={menu} />
        <div className="mt-auto">{account}</div>
      </header>
      <header className="border-border bg-background sticky top-0 z-20 flex items-center gap-2 border-b p-2 md:hidden print:hidden">
        <Drawer side="start" open={isOpen} onOpenChange={(next) => setIsOpen(next)}>
          <DrawerTrigger data-variant="quiet" aria-label={texts.shell.menu}>
            <Menu aria-hidden />
          </DrawerTrigger>
          <DrawerBackdrop />
          <DrawerContent className="overflow-y-auto">
            <DrawerTitle>{brand}</DrawerTitle>
            {/* A press on a place closes the menu, and the page behind it changes. */}
            <div
              onClickCapture={({ target }) =>
                target instanceof Element && target.closest("a") && setIsOpen(false)
              }
            >
              <Places menu={menu} />
            </div>
            <div className="mt-auto">{account}</div>
          </DrawerContent>
        </Drawer>
        <div className="min-w-0 flex-1 truncate font-semibold">{brand}</div>
        {!isWide && search}
      </header>
      <main id="content" tabIndex={-1} className="min-w-0 outline-none">
        {children}
      </main>
    </div>
  );
}

function Places({ menu }: Pick<ShellProps, "menu">) {
  const { language, texts } = useUi();
  return (
    <nav aria-label={texts.shell.menu} className="grid gap-4">
      {menu.map(({ title, places }, at) => (
        <div key={title ?? at} className="grid gap-px">
          {title !== undefined && (
            <h2 className="text-muted-foreground px-2 pb-1 text-xs font-normal">{title}</h2>
          )}
          {places.map(({ label, link, icon, count }) => (
            <Fragment key={label}>
              {renderElement(
                "a",
                {
                  className:
                    "hover:bg-muted aria-[current=page]:bg-muted flex min-h-8 items-center gap-2 px-2 no-underline aria-[current=page]:font-semibold pointer-coarse:min-h-11 [&>svg]:size-4 [&>svg]:shrink-0",
                  children: (
                    <>
                      {icon}
                      <span className="min-w-0 flex-1 truncate">{label}</span>
                      {count !== undefined && count > 0 && (
                        <span className="text-muted-foreground font-normal tabular-nums">
                          {count.toLocaleString(language)}
                        </span>
                      )}
                    </>
                  ),
                },
                link,
              )}
            </Fragment>
          ))}
        </div>
      ))}
    </nav>
  );
}
