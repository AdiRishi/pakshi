import { useWidth } from "@repo/ui";

/** The document stands on it with a margin, as in a browser. */
const width = 832;
/** Of A4, which is higher than Letter. */
const height = Math.round(width * Math.SQRT2);

/** A document as its buyer sees it, made smaller where there is less room. It is only a picture here. */
export function Paper({ html, title }: { html: string; title: string }) {
  const { ref, width: room } = useWidth();
  const scale = Math.min(1, (room || width) / width);
  return (
    <div
      ref={ref}
      dir="ltr"
      className="border-border rounded-ui overflow-hidden border"
      style={{ height: height * scale }}
    >
      <iframe
        srcDoc={html}
        title={title}
        sandbox=""
        className="origin-top-left bg-white"
        style={{ width, height, scale: String(scale) }}
      />
    </div>
  );
}
