import {
  Drawer,
  DrawerBackdrop,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from "@ui-sdk/react/drawer";
import clsx from "clsx";
import { Menu } from "lucide-react";
import {
  Fragment,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react";

import { PlainLink } from "../actions/text-link.tsx";
import { useUi } from "./context.ts";

export interface Place {
  readonly label: string;
  /** Says itself whether it is open, with `aria-current="page"`. */
  readonly link: ReactElement;
  readonly icon?: ReactNode;
  /** A hook that says how much waits there, such as orders to send. */
  readonly useCount?: (() => number) | undefined;
  /** The pages below it. */
  readonly places?: readonly Place[] | undefined;
  /** Whether those show, such as while somebody is in one of them. */
  readonly isUnfolded?: boolean;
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

/**
 * The frame around every page: the menu beside it, or behind a button on a phone. What stays on the
 * screen while somebody scrolls stands at `--frame-top`, below the frame.
 */
export function Shell({ brand, home, site, search, menu, account, children }: ShellProps) {
  const { texts } = useUi();
  const [isOpen, setIsOpen] = useState(false);
  // It is there once, because it listens for a key.
  const isWide = useSyncExternalStore(
    onWidth,
    () => wide().matches,
    () => true,
  );
  const name = (
    <PlainLink
      link={home}
      className="inline-flex min-w-0 items-center justify-start font-semibold wrap-anywhere pointer-coarse:min-h-11"
    >
      {brand}
    </PlainLink>
  );
  return (
    <div className="min-h-dvh [--frame-top:3.0625rem] md:grid md:grid-cols-[14.5rem_minmax(0,1fr)] md:[--frame-top:0px] print:block pointer-coarse:max-md:[--frame-top:3.8125rem]">
      <PlainLink
        link={<SkipLink />}
        className="bg-background sr-only z-50 p-3 focus:not-sr-only focus:absolute focus:start-2 focus:top-2"
      >
        {texts.shell.skip}
      </PlainLink>
      <header className="border-border sticky top-0 hidden h-dvh flex-col gap-4 overflow-y-auto border-e p-3 md:flex print:hidden">
        <div className="grid gap-0.5 px-2 pt-1">
          {name}
          {site}
        </div>
        {isWide && search}
        <Places menu={menu} />
        <div className="mt-auto">{account}</div>
      </header>
      <header className="border-border bg-canvas sticky top-0 z-20 flex h-(--frame-top) items-center gap-2 border-b px-2 md:hidden print:hidden">
        <Drawer side="start" open={isOpen} onOpenChange={(next) => setIsOpen(next)}>
          <DrawerTrigger data-variant="quiet" aria-label={texts.shell.menu}>
            <Menu aria-hidden />
          </DrawerTrigger>
          <DrawerBackdrop />
          <DrawerContent className="overflow-y-auto">
            <DrawerTitle>{brand}</DrawerTitle>
            {site}
            {/* A press on a place closes the menu, unless there are others below it to choose from. */}
            <div
              onClickCapture={({ target }) => {
                if (!(target instanceof Element)) return;
                if (target.closest("a") && !target.closest("[data-folded]")) setIsOpen(false);
              }}
            >
              <Places menu={menu} />
            </div>
            <div className="mt-auto">{account}</div>
          </DrawerContent>
        </Drawer>
        <div className="flex min-w-0 flex-1">{name}</div>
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

function Places({ menu }: Pick<ShellProps, "menu">) {
  const { texts } = useUi();
  return (
    <nav aria-label={texts.shell.menu} className="grid gap-4">
      {menu.map(({ title, places }, at) => (
        <div key={title ?? at} className="grid gap-px">
          {title !== undefined && (
            <h2 className="text-muted-foreground px-2 pb-1 text-xs font-normal">{title}</h2>
          )}
          {/* Two can have the same name, and none of them keeps anything. */}
          {places.map((place, order) => (
            <Fragment key={`${order} ${place.label}`}>
              <PlaceLink place={place} />
              {place.isUnfolded &&
                place.places?.map((below, order) => (
                  <PlaceLink key={`${order} ${below.label}`} place={below} isBelow />
                ))}
            </Fragment>
          ))}
        </div>
      ))}
    </nav>
  );
}

interface PlaceLinkProps {
  place: Place;
  isBelow?: boolean;
}

const PlaceLink = ({
  place: { label, link, icon, useCount, places, isUnfolded = false },
  isBelow = false,
}: PlaceLinkProps) => (
  <span data-folded={(places !== undefined && !isUnfolded) || undefined} className="contents">
    <PlainLink
      link={link}
      className={clsx(
        "hover:bg-muted rounded-ui flex min-h-8 items-center gap-2 py-1 pe-2 aria-[current=page]:font-semibold pointer-coarse:min-h-11 [&>svg]:size-4 [&>svg]:shrink-0",
        isBelow ? "ps-8" : "ps-2",
        !isUnfolded &&
          "aria-[current=page]:bg-background aria-[current=page]:ring-border aria-[current=page]:[&>svg]:text-primary aria-[current=page]:ring-1",
      )}
    >
      {!isBelow && icon}
      <span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
      {useCount && <Count useCount={useCount} />}
    </PlainLink>
  </span>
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
