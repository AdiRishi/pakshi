interface Showing {
  starts: string;
  hall: string;
  film: { minutes: number } | null;
}

function quarterHour(time: string) {
  const [hours = 0, minutes = 0] = time.split(":").map(Number);
  return hours * 4 + Math.floor(minutes / 15);
}

/**
 * Give each quarter of an hour one grid row. Showings arrive in order of start time. When staff put a
 * replacement in the same hall and slot as a cancelled showing, it takes the next free row.
 */
export function layOutDay<T extends Showing>(showings: readonly T[]) {
  const first = Math.floor(Math.min(...showings.map(({ starts }) => quarterHour(starts))) / 4) * 4;
  const nextRow = new Map<string, number>();
  const placed = showings.map((showing) => {
    const row = Math.max(quarterHour(showing.starts) - first + 1, nextRow.get(showing.hall) ?? 1);
    nextRow.set(showing.hall, row + 1);
    return { showing, row };
  });
  const slots = placed.map(({ showing, row }, index) => {
    const running = Math.ceil((showing.film?.minutes ?? 60) / 15);
    const next = placed.slice(index + 1).find((later) => later.showing.hall === showing.hall);
    const end = next?.row ?? row + running;
    return { showing, row, end, share: Math.min(1, running / (end - row)) };
  });
  const last = Math.max(...slots.map(({ end }) => end));
  const hours = Array.from({ length: Math.ceil((last - 1) / 4) }, (_, hour) => ({
    label: `${first / 4 + hour}:00`,
    row: hour * 4 + 1,
  }));
  return { slots, hours };
}
