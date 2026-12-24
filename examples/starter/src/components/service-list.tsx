import type { Client } from "pakshi";

import type config from "../../pakshi.config";

type Draft = NonNullable<Awaited<ReturnType<Client<typeof config>["content"]["preview"]>>>;
type Service = Extract<Draft, { collection: "services" }>;

const pounds = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  trailingZeroDisplay: "stripIfInteger",
});

export function ServiceList({ services }: { services: readonly Pick<Service, "id" | "data">[] }) {
  return (
    <ul>
      {services.map(({ id, data: { name, price, description } }) => (
        <li key={id} className="service">
          <h3 className="text-2xl font-medium tracking-tight sm:text-3xl">
            {name || "Untitled service"}
          </h3>
          <p className="text-lg sm:text-right">
            {price === undefined ? "No price yet" : `From ${pounds.format(price)}`}
          </p>
          {description && (
            <p className="max-w-[36rem] leading-relaxed text-pretty whitespace-pre-line text-stone-600">
              {description}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}
