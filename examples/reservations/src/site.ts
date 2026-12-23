import { defineSiteModule } from "pakshi";

export function reservations(capacity: number) {
  return defineSiteModule({
    name: "reservations",
    version: "1.0.0",
    options: { capacity },
    client: (invoke) => ({
      async reserve(reference: string) {
        const status = await invoke("reserve", { reference });
        if (status === "reserved" || status === "full") return status;
        throw new Error("Invalid reservation result.");
      },
    }),
  });
}
