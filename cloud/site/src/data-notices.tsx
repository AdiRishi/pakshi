import { Command } from "./components";
import type { openProject } from "./pages";

type Project = Awaited<ReturnType<typeof openProject>>;

/** What stopped halfway, or changed all records. A project that is offline says why itself. */
export function DataNotices({ restoring, working, rewind }: Project) {
  return (
    <>
      {restoring && !working && (
        <section className="bg-beak-wash mt-8 rounded-lg px-5 py-4">
          <h2 className="text-base">A restore hasn’t finished</h2>
          <p className="mt-1">
            Not all of the data is there, so nothing can be deployed. Run the same command again,
            and it goes on.
          </p>
        </section>
      )}
      {rewind && rewind.problem !== null && (
        <section className="border-danger mt-8 border-l-4 pl-5">
          <h2>The records are as they were before</h2>
          <p className="mt-2 break-words">
            They should have gone back to {rewind.to}. {rewind.problem}
          </p>
        </section>
      )}
      {rewind && rewind.undo !== null && (
        <section className="mt-8 max-w-xl">
          <h2>The records were taken back to {rewind.to}</h2>
          <p className="text-muted mt-1 mb-3">This returns to those from before.</p>
          <Command>{`npx pakshi rewind ${rewind.undo}`}</Command>
        </section>
      )}
    </>
  );
}
