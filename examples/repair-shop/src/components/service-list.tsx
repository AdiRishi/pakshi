import type { ReactNode } from "react";

import { formatPounds } from "../money";

export interface Service {
  id: string;
  data: { name?: string; price?: number; description?: string };
}

interface ServiceListProps {
  services: readonly Service[];
  action?: (service: Service) => ReactNode;
}

export function ServiceList({ services, action }: ServiceListProps) {
  return (
    <ul>
      {services.map((service) => {
        const { name, price, description } = service.data;
        return (
          <li key={service.id} className="service">
            <h3 className="text-2xl font-bold tracking-[-0.03em] sm:text-3xl">
              {name || "Untitled service"}
            </h3>
            <p className="text-xl sm:text-right">
              {price === undefined ? "No price yet" : `From ${formatPounds(price)}`}
            </p>
            <p className="text-slate max-w-[36rem] leading-relaxed text-pretty whitespace-pre-line">
              {description}
            </p>
            {action && <p className="sm:text-right">{action(service)}</p>}
          </li>
        );
      })}
    </ul>
  );
}
