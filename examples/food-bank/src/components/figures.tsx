import { parcelsPerVan, weekdays } from "../rules";

/** Everybody in the household. The number under a child is their age. */
export function Household({ adults, ages }: { adults: number; ages: readonly number[] }) {
  return (
    <div aria-hidden className="flex flex-wrap items-end gap-x-3 gap-y-2">
      {Array.from({ length: adults }, (_, adult) => (
        <Person key={`adult ${adult}`} height={76} className="fill-ink mb-6" />
      ))}
      {ages.map((age, child) => (
        <span key={`child ${child}`} className="font-tag grid justify-items-center leading-none">
          <Person height={32 + age * 2} className="fill-cobalt" />
          <span className="mt-1 text-xl font-extrabold">{age}</span>
        </span>
      ))}
    </div>
  );
}

const Person = ({ height, className }: { height: number; className: string }) => (
  <svg viewBox="0 0 32 76" height={height} className={className}>
    <circle cx="16" cy="11" r="11" />
    <path d="M2 76V42q0-16 14-16t14 16v34z" />
  </svg>
);

/** The van with room for every parcel of the day. An outline is a parcel that nobody has packed yet. */
export function Load({ packed, toPack }: { packed: number; toPack: number }) {
  const columns = parcelsPerVan / 2;
  return (
    <svg aria-hidden viewBox="0 0 320 128" className="block w-full max-w-md">
      <path d="M232 34h40q8 0 12 8l14 26q18 4 18 16v24h-84z" className="fill-pea" />
      <path d="M244 44h24q5 0 7 4l10 20h-41z" className="fill-sky" />
      <path d="M4 14q0-8 8-8h216q8 0 8 8v94H4z" className="fill-pea" />
      <path d="M12 16h212v80H12z" className="fill-white" />
      {Array.from({ length: packed + toPack }, (_, parcel) => {
        const x = 16 + (parcel % columns) * 30;
        const y = parcel < columns ? 60 : 24;
        return parcel < packed ? (
          <g key={parcel}>
            <path d={`M${x} ${y}h26v34h-26z`} className="fill-crust" />
            <path d={`M${x + 9} ${y}h8v11h-8z`} className="fill-squash" />
          </g>
        ) : (
          <rect
            key={parcel}
            x={x + 1}
            y={y + 1}
            width="24"
            height="32"
            strokeWidth="2"
            strokeDasharray="4 3"
            className="stroke-ink fill-none"
          />
        );
      })}
      {[60, 268].map((x) => (
        <g key={x}>
          <circle cx={x} cy="108" r="18" className="fill-ink" />
          <circle cx={x} cy="108" r="7" className="fill-foil" />
        </g>
      ))}
    </svg>
  );
}

/** The warehouse door on each day of the week, rolled up when families and donors can come. */
export function Doors({ open }: { open: readonly string[] }) {
  return (
    <div aria-hidden className="border-ink grid grid-cols-7 gap-1.5 border-b-8 sm:gap-3">
      {weekdays.map((day) => {
        const isOpen = open.includes(day);
        return (
          <div key={day} className="text-center">
            <p className={`mb-2 ${isOpen ? "font-extrabold" : "text-plum"}`}>{day.slice(0, 3)}</p>
            <svg viewBox="0 0 64 92" className="block w-full">
              <path d="M0 0h64v92H0z" className="fill-ink" />
              <path d="M6 14h52v78H6z" className={isOpen ? "fill-custard" : "fill-foil"} />
              {isOpen ? (
                <>
                  <path d="M6 14h52v10H6z" className="fill-foil" />
                  <path d="M12 66h24v26H12zM36 74h18v18H36z" className="fill-crust" />
                  <path d="M21 66h6v9h-6zM42 74h6v7h-6z" className="fill-squash" />
                </>
              ) : (
                <path
                  d="M6 24h52M6 36h52M6 48h52M6 60h52M6 72h52M6 84h52"
                  strokeWidth="2"
                  className="stroke-plum"
                />
              )}
            </svg>
          </div>
        );
      })}
    </div>
  );
}
