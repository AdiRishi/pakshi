import { createFileRoute } from "@tanstack/react-router";

import { ServiceList } from "../components/service-list";
import { listServices } from "../services";
import { shop } from "../shop";

export const Route = createFileRoute("/")({
  loader: () => listServices(),
  component: Home,
  errorComponent: Unavailable,
});

function Home() {
  const services = Route.useLoaderData();
  return (
    <>
      <header className="bg-wall">
        <div className="page flex items-center justify-between py-6">
          <p className="flex items-center gap-3 text-xl font-semibold tracking-tight">
            <img src="/icon.svg" alt="" width="28" height="28" />
            {shop.name}
          </p>
          <a href="#visit" className="link">
            Visit the workshop
          </a>
        </div>
      </header>
      <main>
        <div className="bg-wall">
          <div className="page pt-4 pb-20 sm:pb-28">
            <div className="frame">
              <div className="mount">
                <div className="print">
                  <h1>Picture frames, made to measure</h1>
                  <p>
                    Bring us a print, a painting or your grandmother’s embroidery. We cut, join and
                    finish every frame in our own workshop.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
        <section aria-labelledby="services" className="page section split">
          <h2 id="services" className="heading">
            Services
          </h2>
          {services.length > 0 ? (
            <ServiceList services={services} />
          ) : (
            <div className="max-w-[36rem] text-lg leading-relaxed">
              <p>
                We price each piece individually. Send us its size and a photo, and we will reply
                with a quote.
              </p>
              <p className="mt-6">
                <a href={`mailto:${shop.email}`} className="link">
                  Ask for a quote
                </a>
              </p>
            </div>
          )}
        </section>
      </main>
      <footer id="visit" className="bg-ink text-white">
        <div className="page section split">
          <h2 className="heading">Bring it in</h2>
          <div className="max-w-[36rem] text-lg leading-relaxed">
            <p>
              Bring the piece and a photo of the wall it will hang on. You can hold each moulding
              against the piece before you choose.
            </p>
            <address className="mt-8 not-italic">
              {shop.address}
              <br />
              {shop.hours}
              <br />
              <a href={`mailto:${shop.email}`} className="link">
                {shop.email}
              </a>
            </address>
          </div>
        </div>
      </footer>
    </>
  );
}

function Unavailable() {
  return (
    <main className="page section">
      <h1 className="heading">This page did not load</h1>
      <p className="mt-6 text-lg">
        <a href="/" className="link">
          Try again
        </a>
      </p>
    </main>
  );
}
