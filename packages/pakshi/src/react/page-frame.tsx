import { useEffect, useRef, type ReactNode } from "react";

interface PageFrameProps {
  /** An address of Pakshi's own, on this site. */
  readonly src: string;
  readonly title: string;
  /** Room for the page until it has loaded, as in CSS, so that little below it moves then. */
  readonly room: string;
  readonly className?: string | undefined;
}

/** Shows one of Pakshi's pages inside a page of the site, as high as what is in it. */
export function PageFrame({ src, title, room, className }: PageFrameProps): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let heights: ResizeObserver | undefined;
    const follow = () => {
      heights?.disconnect();
      const page = element.contentDocument;
      const own = page?.defaultView;
      if (!page?.body || !own) return;
      // The frame's own observer. One from this window reports an error each time that it runs.
      heights = new own.ResizeObserver(([body]) => {
        if (body) element.style.height = `${Math.ceil(body.borderBoxSize[0]?.blockSize ?? 0)}px`;
      });
      heights.observe(page.body);
      if (page.title) element.title = page.title;
    };
    // The page may have loaded before React was ready.
    follow();
    element.addEventListener("load", follow);
    return () => {
      element.removeEventListener("load", follow);
      heights?.disconnect();
    };
  }, []);

  return (
    <iframe
      ref={frame}
      src={src}
      title={title}
      className={className}
      // The page has a little room around it, so that the outline of a focused field isn't cut off.
      style={{
        display: "block",
        width: "calc(100% + 0.5rem)",
        height: room,
        margin: "-0.25rem",
        border: 0,
      }}
    />
  );
}
