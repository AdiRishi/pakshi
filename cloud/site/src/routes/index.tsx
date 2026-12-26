import { createFileRoute } from "@tanstack/react-router";

import { organization } from "../organization";

export const Route = createFileRoute("/")({ component: Home });

/** What the command prints, so that people see what they get. */
const steps = [
  "Uploading 34 files ...",
  "Creating the database ...",
  "Uploading the site ...",
  "Testing release 1 before visitors get it ...",
  "Switching visitors to release 1 ...",
];

function Home() {
  return (
    <main className="flex flex-1 flex-col">
      <div className="page pt-10 pb-12 sm:pt-16">
        <h1 className="max-w-xl sm:text-5xl">
          Put a Pakshi site online without a Cloudflare account
        </h1>
        <p className="text-muted mt-5 max-w-lg text-lg">
          Pakshi Cloud runs the site, its Studio and its database. You deploy it from the folder
          that it is in.
        </p>
      </div>
      <div className="bg-night text-night-ink flex-1">
        <div className="page py-10 sm:py-14">
          <div className="space-y-2 font-mono text-[0.95rem] leading-6 *:pl-[2ch] *:-indent-[2ch]">
            <p className="font-semibold text-white">npx pakshi deploy</p>
            {steps.map((step) => (
              <p key={step} className="text-night-muted">
                {step}
              </p>
            ))}
            <p>Release 1 is live after 41 seconds.</p>
          </div>
          <p className="mt-10 max-w-lg">
            It is for the people of {organization.name}. If that is you,{" "}
            <a
              href="/sign-in?returnTo=/projects"
              className="font-semibold underline underline-offset-4"
            >
              sign in with your email address
            </a>
            .
          </p>
        </div>
      </div>
    </main>
  );
}
