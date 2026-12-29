const silks = ["text-lac", "text-leaf", "text-lotus", "text-silk"];

/** One mat for each place. Somebody already sits on the ones that are taken. */
export const Mats = ({ places, left }: { places: number; left: number }) => (
  <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
    <span className="flex" aria-hidden>
      {Array.from({ length: places }, (_, index) => (
        <svg key={index} viewBox="0 0 34 40" className={`h-10 ${silks[index % silks.length]}`}>
          <path fill="#d9a441" stroke="#8a4a1c" strokeWidth="1.500" d="M7 30h25l-5 8H2z" />
          {index < places - left && (
            <>
              <path fill="currentColor" d="M4 34c0-5 4-7 6-9 0-7 2-10 7-10s7 3 7 10c2 2 6 4 6 9z" />
              <circle cx="17" cy="9" r="6.500" fill="#1c1626" />
            </>
          )}
        </svg>
      ))}
    </span>
    <span className="font-medium">{left ? `${left} of ${places} mats free` : "Full"}</span>
  </div>
);
