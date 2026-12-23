import { Link, createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { Brand } from "../components/brand";
import { Enquiry } from "../components/enquiry";
import { defaultLocale } from "../locale";
import { messages } from "../messages";

const getEnquiry = createServerFn().handler(({ context }) =>
  context.site.forms.get("group-enquiry"),
);

export const Route = createFileRoute("/")({
  loader: () => getEnquiry(),
  head: () => ({ meta: [{ title: "Weekend Walks | Group enquiry" }] }),
  component: HarbourLoop,
});

function HarbourLoop() {
  const form = Route.useLoaderData();
  return (
    <main className="min-h-svh lg:grid lg:grid-cols-2">
      <header className="harbour">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <Brand />
          <Link to="/$locale/walks" params={{ locale: defaultLocale }} className="link font-medium">
            {messages[defaultLocale].calendar}
          </Link>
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
