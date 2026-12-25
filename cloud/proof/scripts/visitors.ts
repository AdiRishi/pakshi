import type { OpenProject } from "./project.ts";

/** People who read the home page and book, until somebody says stop. */
export function sendVisitors(project: OpenProject, name: string) {
  let isOpen = true;
  const editions = new Map<string, number>();
  const failures: string[] = [];
  const booked: string[] = [];
  const read = async () => {
    while (isOpen) {
      const response = await project.open();
      const text = await response.text();
      const edition = /Edition (\w+)/u.exec(text)?.[1];
      if (response.ok && edition) editions.set(edition, (editions.get(edition) ?? 0) + 1);
      else failures.push(`reading: ${response.status} ${text.slice(0, 200)}`);
    }
  };
  const book = async (person: number) => {
    for (let count = 1; isOpen; count += 1) {
      const booking = `${name} ${person} ${count}`;
      const response = await project.post("book", booking);
      if (response.ok) booked.push(booking);
      else failures.push(`booking: ${response.status} ${(await response.text()).slice(0, 200)}`);
    }
  };
  const people = Promise.all([read(), read(), read(), read(), book(1), book(2)]);
  return async () => {
    isOpen = false;
    await people;
    const kept = new Set(await project.bookings());
    return {
      read: Object.fromEntries(editions),
      booked: booked.length,
      lost: booked.filter((booking) => !kept.has(booking)),
      failures,
    };
  };
}
