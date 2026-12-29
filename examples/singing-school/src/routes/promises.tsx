import { createFileRoute } from "@tanstack/react-router";

import { Entrance } from "../components/Entrance";

export const Route = createFileRoute("/promises")({
  head: () => ({ meta: [{ title: "What I promise you | Asha’s Music Room" }] }),
  component: () => (
    <main>
      <Entrance title="What I promise you" />
      <div className="page grid gap-x-16 gap-y-12 py-12 lg:grid-cols-2">
        <section>
          <h2 className="text-3xl! sm:text-4xl!">When you can’t come</h2>
          <p className="mt-3">
            Cancel a class or a lesson at least 24 hours before it starts, and you get back what you
            paid with, the money or your free class. After that nothing comes back, because I have
            kept the place for you. If I have to cancel, you always get it back.
          </p>
        </section>
        <section>
          <h2 className="text-3xl! sm:text-4xl!">When you stop your membership</h2>
          <p className="mt-3">
            You can stop at any time, with one click in your room. Everything stays open until the
            end of what you have paid for.
          </p>
        </section>
        <section>
          <h2 className="text-3xl! sm:text-4xl!">Children</h2>
          <p className="mt-3">
            Children have no account here. A parent books, pays and says who comes. I ask only for a
            first name.
          </p>
        </section>
        <section>
          <h2 className="text-3xl! sm:text-4xl!">Your recordings</h2>
          <p className="mt-3">
            Only you and I can hear your homework, and my answer. I never use a recording for
            anything else. A year after you sent it, the recording is deleted for good. I can’t
            bring it back either.
          </p>
        </section>
        <section>
          <h2 className="text-3xl! sm:text-4xl!">Your address</h2>
          <p className="mt-3">I give your address to nobody.</p>
        </section>
        <section>
          <h2 className="text-3xl! sm:text-4xl!">Rupees or pounds</h2>
          <p className="mt-3">
            In India you pay in rupees, and everywhere else in pounds. The country of your first
            payment decides. If you move, <a href="mailto:asha@musicroom.example">write to me</a>,
            and I change it.
          </p>
        </section>
      </div>
    </main>
  ),
});
