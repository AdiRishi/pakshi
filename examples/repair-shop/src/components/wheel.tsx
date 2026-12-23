const spokes = Array.from({ length: 28 }, (_, index) => {
  const angle = (index / 28) * Math.PI * 2;
  // Neighbouring spokes leave the hub in opposite directions, so they cross.
  const lean = index % 2 === 0 ? 1.15 : -1.15;
  const at = (radius: number, turn: number) => ({
    x: (200 + radius * Math.cos(turn)).toFixed(1),
    y: (200 + radius * Math.sin(turn)).toFixed(1),
  });
  return { hub: at(17, angle + lean), rim: at(170, angle) };
});

export function Wheel({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 400" fill="none" stroke="currentColor" aria-hidden className={className}>
      <g className="wheel-spin">
        <g className="wheel-true">
          <circle cx="200" cy="200" r="188" strokeWidth="17" />
          <circle cx="200" cy="200" r="173" strokeWidth="6" stroke="#fff" />
          {spokes.map(({ hub, rim }, index) => (
            <path key={index} d={`M${hub.x} ${hub.y}L${rim.x} ${rim.y}`} strokeWidth="1.5" />
          ))}
          <path d="M200 40v-18" strokeWidth="5" />
          <circle cx="200" cy="200" r="19" fill="#fff" strokeWidth="6" />
          <circle cx="200" cy="200" r="5" fill="currentColor" stroke="none" />
          <rect
            x="262"
            y="82"
            width="38"
            height="13"
            rx="3"
            transform="rotate(-58 281 88)"
            fill="#ff6a3d"
            stroke="none"
          />
        </g>
      </g>
    </svg>
  );
}
