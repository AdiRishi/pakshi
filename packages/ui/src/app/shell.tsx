import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import clsx from "clsx";
import { ChevronRight, Menu, X } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

import { PlainLink } from "../actions/text-link.tsx";
import { useUi } from "./context.ts";
import { useIsWide } from "./use-is-wide.ts";

export interface Place {
  readonly label: string;
  /** Says itself whether it is open, with `aria-current="page"`. */
  readonly link: ReactElement;
  readonly icon?: ReactNode;
  /** Whether the reader is on this page or on one below it, such as an order in the list of orders. */
  readonly isHere?: boolean;
  /** A hook that says how much waits there, such as orders to send. */
  readonly useCount?: (() => number) | undefined;
}

/** Places under one name, which opens and closes in the menu and isn't a page itself. */
export interface PlaceGroup {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly places: readonly Place[];
  /** Whether it is open before the reader has been in one of its places. */
  readonly startsOpen: boolean;
  /** How much waits in all of them, for while it is closed. */
  readonly useCount?: (() => number) | undefined;
}

interface ShellProps {
  /** The name of the site. */
  brand: string;
  /** The link to the first page, which the name is. */
  home: ReactElement;
  /** Below the name, such as a link to the website. */
  site?: ReactNode;
  /** Such as `CommandPalette`. */
  search?: ReactNode;
  /** The groups of the menu. The first one has no title. */
  menu: readonly {
    readonly title?: string;
    readonly places: readonly (Place | PlaceGroup)[];
  }[];
  /** What is about the reader, at the bottom of the menu. */
  account?: ReactNode;
  children: ReactNode;
}

/**
 * The frame around every page: the menu beside it, or behind a button on a phone. What stays on the
 * screen while somebody scrolls stands at `--frame-top`, below the frame.
 */
export function Shell({ brand, home, site, search, menu, account, children }: ShellProps) {
  const { texts } = useUi();
  const [isOpen, setIsOpen] = useState(false);
  // It is there once, because it listens for a key.
  const isWide = useIsWide();
  const all = menu.flatMap(({ places }) =>
    places.flatMap((place) => ("places" in place ? place.places : [place])),
  );
  const at = all.findIndex(({ isHere }) => isHere);
  const here = all[at];
  const hasChosen = useRef(false);
  return (
    <div className="min-h-dvh [--frame-top:3.0625rem] md:grid md:grid-cols-[14.5rem_minmax(0,1fr)] md:[--frame-top:0px] print:block pointer-coarse:max-md:[--frame-top:3.8125rem]">
      <PlainLink
        link={<SkipLink />}
        className="bg-background sr-only z-50 p-3 focus:not-sr-only focus:absolute focus:start-2 focus:top-2"
      >
        {texts.shell.skip}
      </PlainLink>
      <header className="border-border sticky top-0 hidden h-dvh flex-col gap-3 border-e p-3 md:flex print:hidden">
        <div className="grid shrink-0 gap-0.5 px-2 pt-1">
          <PlainLink
            link={home}
            className="line-clamp-3 font-semibold wrap-anywhere pointer-coarse:min-h-11"
          >
            {brand}
          </PlainLink>
          {site}
        </div>
        {isWide && search}
        <Places menu={menu} at={at} />
        {account !== undefined && <div className="shrink-0">{account}</div>}
      </header>
      <header className="border-border bg-canvas sticky top-0 z-20 flex h-(--frame-top) items-center gap-2 border-b px-2 md:hidden print:hidden">
        <Drawer
          side="start"
          open={isOpen}
          onOpenChange={(next) => {
            hasChosen.current = false;
            setIsOpen(next);
          }}
        >
          <DrawerTrigger
            data-variant="quiet"
            className="h-auto min-w-0 flex-1 justify-start gap-3 px-2 py-0.5 text-start"
          >
            <Menu aria-hidden />
            <span className="sr-only">{texts.shell.menu}</span>{" "}
            <span className="grid min-w-0">
              <span
                className={clsx(
                  "truncate",
                  here ? "text-muted-foreground text-xs font-normal" : "font-semibold",
                )}
              >
                {brand}
              </span>{" "}
              {here && <span className="truncate font-semibold">{here.label}</span>}
            </span>
          </DrawerTrigger>
          <DrawerBackdrop />
          <DrawerContent
            initialFocus={here && "[aria-current=page]"}
            finalFocus={() => (hasChosen.current ? document.querySelector("main") : null)}
            className="bg-canvas gap-3 p-3"
          >
            <div className="grid shrink-0 gap-0.5 ps-2 pe-12 pt-1">
              <DrawerTitle className="line-clamp-3 text-base wrap-anywhere">{brand}</DrawerTitle>
              {site}
            </div>
            {/* The link hears its press first. A menu that is still opening closes at once and takes it away. */}
            <div
              role="presentation"
              onClick={({ target }) => {
                if (!(target instanceof Element && target.closest("a"))) return;
                hasChosen.current = true;
                setIsOpen(false);
              }}
              className="flex min-h-0 flex-1 flex-col gap-3"
            >
              <Places menu={menu} at={at} />
              {account !== undefined && <div className="shrink-0">{account}</div>}
            </div>
            <DrawerClose
              data-variant="quiet"
              aria-label={texts.close}
              className="absolute end-3 top-3 pointer-coarse:end-1.5 pointer-coarse:top-1.5 pointer-coarse:size-11"
            >
              <X aria-hidden />
            </DrawerClose>
          </DrawerContent>
        </Drawer>
        {!isWide && search}
      </header>
      <main id="content" tabIndex={-1} className="min-w-0 outline-none">
        {children}
      </main>
    </div>
  );
}

const SkipLink = ({ children, ...props }: ComponentProps<"a">) => (
  <a href="#content" {...props}>
    {children}
  </a>
);

interface PlacesProps extends Pick<ShellProps, "menu"> {
  /** Which of all the places the reader is in. */
  at: number;
}

/** The only part of the menu that scrolls, so that the search and the account are always there. */
function Places({ menu, at }: PlacesProps) {
  const { texts } = useUi();
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    nav.current?.querySelector("[aria-current=page]")?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return (
    <nav
      ref={nav}
      aria-label={texts.shell.menu}
      className="ui-menu -mx-3 grid min-h-0 flex-1 scroll-py-12 content-start gap-4 overflow-y-auto overscroll-contain px-3 py-1"
    >
      {menu.map(({ title, places }, order) => (
        <div key={title ?? order} className="grid gap-px">
          {title !== undefined && (
            <h2 className="text-muted-foreground px-2 pb-1 text-xs font-normal">{title}</h2>
          )}
          {/* Two can have the same name. */}
          {places.map((place, order) =>
            "places" in place ? (
              <Group key={`${order} ${place.label}`} group={place} />
            ) : (
              <PlaceLink key={`${order} ${place.label}`} place={place} />
            ),
          )}
        </div>
      ))}
    </nav>
  );
}

const lineClass =
  "hover:bg-muted rounded-ui flex min-h-8 w-full items-center gap-2 py-1 pe-2 text-start pointer-coarse:min-h-11 [&>svg]:size-4 [&>svg]:shrink-0";

function Group({
  group: { label, icon, places, startsOpen, useCount },
}: {
  readonly group: PlaceGroup;
}) {
  const isHere = places.some((place) => place.isHere);
  const [isOpen, setIsOpen] = useState(startsOpen || isHere);
  const [wasHere, setWasHere] = useState(isHere);
  if (isHere !== wasHere) {
    setWasHere(isHere);
    if (isHere) setIsOpen(true);
  }
  return (
    <Collapsible open={isOpen} onOpenChange={(next) => setIsOpen(next)}>
      <CollapsibleTrigger
        data-variant="plain"
        className={clsx(
          "group ps-2",
          lineClass,
          isHere && !isOpen ? "text-primary font-semibold" : "font-normal",
        )}
      >
        {icon}
        <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
        {useCount && !isOpen && <Count useCount={useCount} />}
        <ChevronRight
          aria-hidden
          className="text-muted-foreground group-aria-expanded:rotate-90 rtl:not-group-aria-expanded:-scale-x-100"
        />
      </CollapsibleTrigger>
      <CollapsiblePanel className="text-foreground grid gap-px pt-px">
        {places.map((place, order) => (
          <PlaceLink key={`${order} ${place.label}`} place={place} isBelow />
        ))}
      </CollapsiblePanel>
    </Collapsible>
  );
}

interface PlaceLinkProps {
  place: Place;
  isBelow?: boolean;
}

const PlaceLink = ({ place: { label, link, icon, useCount }, isBelow = false }: PlaceLinkProps) => (
  <PlainLink
    link={link}
    className={clsx(
      lineClass,
      "aria-[current=page]:bg-background aria-[current=page]:ring-border aria-[current=page]:text-primary aria-[current=page]:font-semibold aria-[current=page]:ring-1",
      isBelow ? "ps-8" : "ps-2",
    )}
  >
    {!isBelow && icon}
    <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
    {useCount && <Count useCount={useCount} />}
  </PlainLink>
);

/** An agent finds a place by its name alone, so the number isn't in the text. */
function Count({ useCount }: { useCount: () => number }) {
  const { language } = useUi();
  const count = useCount();
  return (
    count > 0 && (
      <span
        data-count={count.toLocaleString(language)}
        className="text-muted-foreground font-normal tabular-nums"
      />
    )
  );
}
