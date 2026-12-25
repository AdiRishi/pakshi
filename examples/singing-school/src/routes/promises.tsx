import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/promises")({
  head: () => ({ meta: [{ title: "What I promise you | Asha’s Music Room" }] }),
  component: () => (
    <main className="page py-12">
      <h1>What I promise you</h1>
      <div className="mt-10 grid gap-x-12 gap-y-10 lg:grid-cols-2">
        <section>
          <h2>When you can’t come</h2>
          <p className="mt-3">
            Cancel a class or a lesson at least 24 hours before it starts, and you get back what you
            paid with, the money or your free class. After that nothing comes back, because I have
            kept the place for you. If I have to cancel, you always get it back.
          </p>
        </section>
        <section>
          <h2>When you stop your membership</h2>
          <p className="mt-3">
            You can stop at any time, with one click in your room. Everything stays open until the
            end of what you have paid for.
          </p>
        </section>
        <section>
          <h2>Children</h2>
          <p className="mt-3">
            Children have no account here. A parent books, pays and says who comes. I ask only for a
            first name.
          </p>
        </section>
        <section>
          <h2>Your recordings</h2>
          <p className="mt-3">
            Only you and I can hear your homework, and my answer. I never use a recording for
            anything else. A year after you sent it, it is deleted from this site. It then stays in
            a bin that only I can open for 30 more days, and after that it is gone.
          </p>
        </section>
        <section>
          <h2>Your address</h2>
          <p className="mt-3">
            I write to my students now and then. One click at the end of each letter stops them. I
            give your address to nobody.
          </p>
        </section>
        <section>
          <h2>Rupees or pounds</h2>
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
