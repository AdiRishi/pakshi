import { Link, type LinkProps } from "@tanstack/react-router";
import clsx from "clsx";
import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";

interface PageProps {
  title: string;
  /** Where it belongs, such as the list that this record is in. */
  back?: { to: LinkProps; label: string } | undefined;
  /** Its state, or a sentence about it. */
  note?: ReactNode;
  actions?: ReactNode;
  /** `text` for reading and forms, `wide` for tables. */
  width?: "text" | "wide";
  children: ReactNode;
}

/** The frame of every page: its heading, what can be done with it, and what it holds. */
export const Page = ({ title, back, note, actions, width = "wide", children }: PageProps) => (
  <div
    className={clsx(
      "px-5 pt-6 pb-16 sm:px-8 lg:px-12 lg:pt-10",
      width === "text" ? "max-w-[52rem]" : "max-w-[80rem]",
    )}
  >
    <title>{title}</title>
    <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        {back && <BackLink {...back} />}
        <h1 className="text-2xl wrap-anywhere lg:text-3xl">{title}</h1>
        {note && <div className="text-muted-foreground mt-1.5 text-pretty">{note}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
    {children}
  </div>
);

export const BackLink = ({ to, label }: { to: LinkProps; label: string }) => (
  <Link
    {...to}
    className="text-muted-foreground hover:text-ink mb-1 -ml-1 inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 lg:min-h-8"
  >
    <ArrowLeft aria-hidden className="size-4" />
    {label}
  </Link>
);

/** One subject on a page with several. */
export const Section = ({
  title,
  help,
  actions,
  children,
}: {
  title: string;
  help?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) => (
  <section className="border-line border-t py-8 first-of-type:border-t-0 first-of-type:pt-0">
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg">{title}</h2>
        {help && <p className="text-muted-foreground mt-1 max-w-[60ch] text-pretty">{help}</p>}
      </div>
      {actions}
    </div>
    {children}
  </section>
);
