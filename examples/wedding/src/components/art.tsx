import cow from "../art/cow.webp";
import falls from "../art/falls.webp";
import glen from "../art/glen.webp";
import hands from "../art/hands.webp";
import hornbill from "../art/hornbill.webp";
import lamb from "../art/lamb.webp";
import pasta from "../art/pasta.webp";
import pierogi from "../art/pierogi.webp";
import stork from "../art/stork.webp";
import trout from "../art/trout.webp";

const art = {
  hornbill: { src: hornbill, width: 1000, height: 1210 },
  stork: { src: stork, width: 1000, height: 1210 },
  glen: { src: glen, width: 2240, height: 800 },
  hands: { src: hands, width: 860, height: 874 },
  cow: { src: cow, width: 760, height: 897 },
  falls: { src: falls, width: 800, height: 867 },
  Lamb: { src: lamb, width: 300, height: 300 },
  Trout: { src: trout, width: 300, height: 300 },
  Vegan: { src: pierogi, width: 300, height: 300 },
  pasta: { src: pasta, width: 300, height: 300 },
};

/** A picture in cut paper. The words beside it say everything, so it has no text of its own. */
export function Art({
  of,
  className,
  later = false,
}: {
  of: keyof typeof art;
  className: string;
  later?: boolean;
}) {
  return (
    <img
      {...art[of]}
      alt=""
      loading={later ? "lazy" : "eager"}
      className={`pointer-events-none max-w-none select-none ${className}`}
    />
  );
}
