import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { Enquiry } from "../components/enquiry";

const getEnquiry = createServerFn().handler(({ context }) =>
  context.site.forms.get("group-enquiry"),
);

export const Route = createFileRoute("/")({
  loader: () => getEnquiry(),
  component: HarbourLoop,
});

function HarbourLoop() {
  const form = Route.useLoaderData();
  return (
    <main className="min-h-svh lg:grid lg:grid-cols-2">
      <header className="harbour">
        <div className="flex items-center gap-2 text-xl font-extrabold tracking-tight">
          <svg
            aria-hidden="true"
            width="42"
            height="36"
            viewBox="0 0 42 36"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
          >
            <path d="M2 22 11 9l10 13 10-13 9 13M2 29q5-5 10 0t10 0t10 0t8 0" />
            <circle cx="21" cy="7" r="4" fill="currentColor" stroke="none" />
          </svg>
          Weekend Walks
        </div>
        <h1 className="mt-2 leading-none font-extrabold tracking-[-0.065em] lg:mt-7">
          Harbour Loop
        </h1>
      </header>
      <section className="mx-auto w-full max-w-[34rem] self-center px-6 py-6 sm:px-12 sm:py-14">
        {form ? <Enquiry initialForm={form} /> : <p>Group enquiries are currently closed.</p>}
      </section>
    </main>
  );
}
