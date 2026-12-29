import type { ReactNode } from "react";

/** The pages behind the sign-in, for people who work on a phone. */
export function DeskFrame({
  title,
  tabs,
  children,
}: {
  title: string;
  tabs?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="bg-ink sticky top-0 z-10 text-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-4 py-1">
          <p className="font-tag text-2xl font-extrabold">{title}</p>
          <a href="/pakshi/sign-out" className="link py-2 text-base">
            Sign out
          </a>
        </div>
        {tabs && <nav className="mx-auto flex max-w-3xl gap-1 px-2">{tabs}</nav>}
      </header>
      <main className="mx-auto max-w-3xl px-4 pt-8 pb-28">{children}</main>
    </>
  );
}
