import { useEffect, useRef, type ReactNode } from "react";

interface PageFrameProps {
  /** An address of Pakshi's own, on this site. */
  readonly src: string;
  readonly title: string;
  /** Room for the page before it has loaded, as in CSS. It never takes less, so nothing below it moves. */
  readonly room: string;
  readonly className?: string | undefined;
}

/** Shows one of Pakshi's pages inside a page of the site, as high as what is in it. */
export function PageFrame({ src, title, room, className }: PageFrameProps): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const heights = new ResizeObserver(([body]) => {
      if (body) element.style.height = `${Math.ceil(body.borderBoxSize[0]?.blockSize ?? 0)}px`;
    });
    const follow = () => {
      heights.disconnect();
      const page = element.contentDocument;
      if (!page?.body) return;
      heights.observe(page.body);
      if (page.title) element.title = page.title;
    };
    // The page may have loaded before React was ready.
    follow();
    element.addEventListener("load", follow);
    return () => {
      element.removeEventListener("load", follow);
      heights.disconnect();
    };
  }, []);

  return (
    <iframe
      ref={frame}
      src={src}
      title={title}
      className={className}
      style={{ display: "block", width: "100%", minHeight: room, border: 0 }}
    />
  );
}
