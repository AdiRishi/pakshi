import { createFileRoute } from "@tanstack/react-router";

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
          <pre className="overflow-x-auto font-mono text-[0.95rem] leading-8">
            <span className="font-semibold text-white">npx pakshi deploy</span>
            {"\n"}
            <span className="text-night-muted">{steps.join("\n")}</span>
            {"\n"}Release 1 is live after 41 seconds.
          </pre>
          <p className="mt-10 max-w-lg">
            For now, only people who were invited can use it. If that is you,{" "}
            <a href="/pakshi/sign-in" className="font-semibold underline underline-offset-4">
              sign in with your email address
            </a>
            .
          </p>
        </div>
      </div>
    </main>
  );
}
