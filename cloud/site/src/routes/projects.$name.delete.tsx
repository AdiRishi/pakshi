import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { Action, Code, Problem, whyNot } from "../components";
import { startDeletion } from "../projects/settings-pages";

export const Route = createFileRoute("/projects/$name/delete")({ component: Delete });

function Delete() {
  const { name } = Route.useParams();
  const { run, pending, refused } = useAction(startDeletion);
  return (
    <section className="mt-8 max-w-xl">
      <h2>Delete {name}?</h2>
      <ul className="mt-4 list-disc space-y-2 pl-5">
        <li>Visitors find no site from now on, and nobody can deploy it.</li>
        <li>
          Its records, files and Studio go in a week. Until then, an admin can bring it back here as
          it was.
        </li>
        <li>Nobody can use its name again, not even you.</li>
        <li>Payments and saved cards stay with the payment provider.</li>
      </ul>
      <p className="text-muted mt-4">
        In a terminal, <Code>npx pakshi destroy</Code> does the same.
      </p>
      <Problem>{whyNot(refused)}</Problem>
      <div className="mt-7 flex flex-wrap items-center gap-6">
        <Action isBusy={pending} onClick={() => run({ name })}>
          Take it offline and delete it
        </Action>
        <Link to="/projects/$name" params={{ name }} className="link">
          No, keep it
        </Link>
      </div>
    </section>
  );
}
