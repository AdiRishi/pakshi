import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { onAge, refreshPage } from "../page/keep-page.ts";

/**
 * Keeps an open page fresh: it reads its loaders and `useQuery` again every so many seconds, and when
 * somebody comes back to the window. If that fails, such as without a connection, everything stays as it
 * is, with open dialogs and what somebody typed, and the next try comes by itself. `isOld` is true until
 * one works, so that the page can say it, also after an action whose answer came and whose page didn't.
 *
 * Read in loaders and with `useQuery`. A query in `beforeLoad` still puts the error page in place of
 * everything if its request is lost.
 */
export function useFreshPage({ seconds }: { readonly seconds: number }) {
  const router = useRouter();
  const [isOld, setIsOld] = useState(false);
  useEffect(() => onAge(setIsOld), []);
  useEffect(() => {
    let isRunning = false;
    const refresh = async () => {
      // A slow answer would otherwise never be the last one.
      if (isRunning || document.visibilityState !== "visible") return;
      isRunning = true;
      try {
        await refreshPage(router);
      } finally {
        isRunning = false;
      }
    };
    const look = () => void refresh().catch(console.error);
    const timer = setInterval(look, seconds * 1000);
    // A window beside this one doesn't hide it, so coming back can be only a focus.
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [router, seconds]);
  return { isOld };
}
