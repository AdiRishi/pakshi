import { createFileRoute } from "@tanstack/react-router";
import { createServerFn, useServerFn } from "@tanstack/react-start";
import { RichText } from "pakshi/react";

import { buyMembership } from "../buying";
import { site } from "../site";

const openMembership = createServerFn().handler(() => site.data.membership.get());

export const Route = createFileRoute("/membership")({
  loader: () => openMembership(),
  component: Membership,
});

function Membership() {
  const { title, pitch, pricePerYear } = Route.useLoaderData();
  const join = useServerFn(buyMembership);
  return (
    <main>
      <h1>{title}</h1>
      {pitch && <RichText value={pitch} />}
      {pricePerYear && (
        <form action={() => join()}>
          <button>Join for {pricePerYear.text} a year</button>
        </form>
      )}
    </main>
  );
}
