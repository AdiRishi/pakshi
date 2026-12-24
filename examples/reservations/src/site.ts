import { defineSiteModule } from "pakshi";

export function reservations(capacity: number) {
  return defineSiteModule({
    id: "reservations",
    runtime: "@example/reservations/runtime",
    options: { capacity },
    client: (connection) => ({
      /** Repeating a reference returns its place without taking a second seat. */
      reserve: (reference: string) =>
        connection.invoke<"reserved" | "waiting">("reserve", { reference }),
    }),
  });
}
