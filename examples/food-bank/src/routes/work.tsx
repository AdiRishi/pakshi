import { createFileRoute, Link, Outlet } from "@tanstack/react-router";

import { DeskFrame } from "../components/desk-frame";
import { vans } from "../rules";

export const Route = createFileRoute("/work")({ component: Work });

const tab =
  "flex-1 rounded-t-lg px-2 py-3 text-center font-extrabold hover:bg-white/15 aria-[current=page]:bg-white aria-[current=page]:text-ink";

function Work() {
  return (
    <DeskFrame
      title="Warehouse"
      tabs={
        <>
          <Link to="/work" activeOptions={{ exact: true }} className={tab}>
            Today
          </Link>
          {vans.map((van, index) => (
            <Link
              key={van}
              to="/work/van/$number"
              params={{ number: String(index + 1) }}
              className={tab}
            >
              {van}
            </Link>
          ))}
          <Link to="/work/receive" className={tab}>
            Food in
          </Link>
        </>
      }
    >
      <Outlet />
    </DeskFrame>
  );
}
