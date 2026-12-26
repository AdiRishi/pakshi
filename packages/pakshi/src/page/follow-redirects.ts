import { isRedirect, type AnyRouter } from "@tanstack/react-router";

let isListening = false;

/**
 * A loader follows a redirect by itself. A component that calls a query by hand usually catches nothing,
 * and its button would seem dead to somebody who has to sign in first.
 */
export function followRedirects(findRouter: () => AnyRouter | Promise<AnyRouter>) {
  if (isListening) return;
  isListening = true;
  addEventListener("unhandledrejection", (event) => {
    const { reason } = event;
    if (!isRedirect(reason)) return;
    event.preventDefault();
    const follow = async () => {
      const router = await findRouter();
      await router.navigate(router.resolveRedirect(reason).options);
    };
    follow().catch(console.error);
  });
}
