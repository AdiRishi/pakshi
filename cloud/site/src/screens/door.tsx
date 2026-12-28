import type { ReactNode } from "react";

interface DoorProps {
  readonly title: string;
  readonly about?: string;
  readonly children: ReactNode;
}

/**
 * A page outside of the frame, for whoever isn't signed in yet, and for when nothing else can be drawn.
 * It works without the browser's code, so it has only what the server can draw.
 */
export const Door = ({ title, about, children }: DoorProps) => (
  <main className="mx-auto grid min-h-dvh w-full max-w-md content-center gap-5 px-4 py-10">
    <img src="/pakshi.svg" alt="" className="size-9" />
    <header className="grid gap-1">
      <h1 className="text-xl tracking-tight">{title}</h1>
      {about !== undefined && <p className="text-muted-foreground text-pretty">{about}</p>}
    </header>
    <div className="ui-panel grid grid-cols-[minmax(0,1fr)] gap-4">{children}</div>
  </main>
);
