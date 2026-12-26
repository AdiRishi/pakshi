import clsx from "clsx";
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { useId, type ReactElement, type ReactNode } from "react";

import type { Action, LinkAction } from "../actions/action.ts";
import { Button } from "../actions/button.tsx";
import { ActionMenu } from "../actions/menu.tsx";
import { PlainLink } from "../actions/text-link.tsx";
import { useUi } from "../app/context.ts";
import { Saving, type SavingOptions } from "../form/saving.tsx";
import { Readable } from "./readable.tsx";

interface PageProps {
  title: string;
  /** Where this page belongs, such as the list of orders. */
  back?: { readonly label: string; readonly link: ReactElement };
  /** The state of the record, as one or more marks. */
  state?: ReactNode;
  /** What to know about it at a glance, in one line. */
  facts?: ReactNode;
  /** What people come here to do. It stands out, so there is only one. */
  mainAction?: Action | undefined;
  /** Seen without opening a menu. Two are enough. */
  actions?: readonly Action[];
  /** Everything else, in groups. */
  more?: readonly (readonly Action[])[];
  /** The records before and after this one in the list that somebody came from. */
  beside?: {
    readonly previous?: LinkAction | undefined;
    readonly next?: LinkAction | undefined;
  };
  /** Links to the parts of a page that has too much for one. */
  tabs?: ReactNode;
  /** A narrow column for what somebody looks up while they work in the other one. */
  aside?: ReactNode;
  /**
   * The page of the website, beside what somebody writes. It needs a wide screen. `null` while there
   * is no room for it, so that the fields stay where they are when there is.
   */
  preview?: ReactNode;
  /** How its forms are saved, if there is more to say than that they are. */
  saving?: SavingOptions;
  children: ReactNode;
}

/**
 * A list, a record or a form: what it is, what to do with it, and what is in it. Every `Form` in it,
 * also in the narrow column, is saved with one button, which comes when somebody changes something.
 */
export function Page({
  title,
  back,
  state,
  facts,
  mainAction,
  actions = [],
  more = [],
  beside,
  tabs,
  aside,
  preview,
  saving,
  children,
}: PageProps) {
  const { texts } = useUi();
  const id = useId();
  return (
    <Readable
      labelledBy={id}
      className={clsx(
        "mx-auto w-full px-4 pt-5 pb-16 has-data-save-bar:pb-0 md:px-8 md:pt-7",
        preview === undefined && "max-w-7xl",
      )}
    >
      <Saving {...saving}>
        <title>{title}</title>
        <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            {back && (
              <PlainLink
                link={back.link}
                className="text-muted-foreground hover:text-foreground mb-1 inline-flex items-center gap-1"
              >
                <ArrowLeft aria-hidden className="size-3.5 rtl:-scale-x-100" />
                {back.label}
              </PlainLink>
            )}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 id={id} className="text-xl wrap-anywhere">
                {title}
              </h1>
              {state}
            </div>
            {facts !== undefined && <div className="text-muted-foreground mt-1">{facts}</div>}
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            {beside?.previous && (
              <Button
                {...beside.previous}
                isIconOnly
                variant="quiet"
                icon={<ChevronLeft aria-hidden className="rtl:-scale-x-100" />}
              />
            )}
            {beside?.next && (
              <Button
                {...beside.next}
                isIconOnly
                variant="quiet"
                icon={<ChevronRight aria-hidden className="rtl:-scale-x-100" />}
              />
            )}
            <ActionMenu label={texts.moreActions} groups={more} />
            {actions.map((action) => (
              <Button key={action.label} {...action} />
            ))}
            {mainAction && <Button {...mainAction} variant="solid" />}
          </div>
        </header>
        {tabs}
        {preview !== undefined ? (
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-8 xl:grid-cols-[minmax(0,36rem)_minmax(0,1fr)]">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8">{children}</div>
            <div className="sticky top-4 hidden xl:block">{preview}</div>
          </div>
        ) : aside === undefined ? (
          children
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_19rem]">
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8">{children}</div>
            <aside className="lg:border-border grid min-w-0 grid-cols-[minmax(0,1fr)] gap-8 lg:border-s lg:ps-8">
              {aside}
            </aside>
          </div>
        )}
      </Saving>
    </Readable>
  );
}

interface NextStepProps {
  /** What happens next, such as "Pack it and send it by Tuesday". */
  title: string;
  children?: ReactNode;
  action?: Action | undefined;
}

/** What a record waits for. It stands first on its page, so nobody has to look for it. */
export const NextStep = ({ title, children, action }: NextStepProps) => (
  <section className="border-foreground rounded-ui flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border p-4">
    <div className="min-w-0 flex-1 basis-64">
      <h2 className="text-base">{title}</h2>
      {children !== undefined && <div className="text-muted-foreground mt-0.5">{children}</div>}
    </div>
    {action && <Button {...action} variant="solid" />}
  </section>
);

interface SectionProps {
  title: string;
  description?: ReactNode;
  action?: Action | undefined;
  children: ReactNode;
}

export function Section({ title, description, action, children }: SectionProps) {
  const id = useId();
  return (
    <Readable labelledBy={id} className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div>
          <h2 id={id} className="text-base">
            {title}
          </h2>
          {description !== undefined && (
            <p className="text-muted-foreground max-w-prose text-pretty">{description}</p>
          )}
        </div>
        {action && (
          <span className="-mx-3 -my-1.5">
            <Button {...action} variant="quiet" />
          </span>
        )}
      </header>
      {children}
    </Readable>
  );
}

/** Names with their values, such as what a payment consists of. Empty values are left out. */
export const Facts = ({ items }: { items: readonly (readonly [string, ReactNode])[] }) => (
  <dl className="grid gap-2.5">
    {items.map(
      ([name, value]) =>
        value !== null &&
        value !== undefined &&
        value !== false &&
        value !== "" && (
          <div
            key={name}
            className="grid gap-x-4 sm:grid-cols-[9rem_minmax(0,1fr)] lg:in-[aside]:block"
          >
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="min-w-0 wrap-anywhere">{value}</dd>
          </div>
        ),
    )}
  </dl>
);

interface PageTabsProps {
  label: string;
  /** Links that say themselves which of them is open, with `aria-current="page"`. */
  links: readonly { readonly label: string; readonly link: ReactElement }[];
}

/** Links between pages that belong together. */
export const PageTabs = ({ label, links }: PageTabsProps) => (
  <nav aria-label={label} className="border-border mb-6 flex gap-5 overflow-x-auto border-b">
    {links.map((tab) => (
      <PlainLink
        key={tab.label}
        link={tab.link}
        className="text-muted-foreground hover:text-foreground aria-[current=page]:border-foreground aria-[current=page]:text-foreground -mb-px border-b-2 border-transparent py-2 font-medium whitespace-nowrap"
      >
        {tab.label}
      </PlainLink>
    ))}
  </nav>
);
