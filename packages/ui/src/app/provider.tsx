import { OverlayHost } from "@ui-sdk/react/overlays";
import { Preferences } from "@ui-sdk/react/preferences";
import { Toast, ToastAction, ToastClose, ToastDescription, ToastTitle } from "@ui-sdk/react/toast";
import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

import { Questions } from "../actions/question.tsx";
import { colorScheme } from "./color-scheme.ts";
import { UiContext, type UiSettings } from "./context.ts";
import { inBackground } from "./in-background.ts";
import { useIsWide } from "./use-is-wide.ts";

/**
 * Stands once around an app. It has the language, the clock and the words for every component, and
 * it shows messages and questions. It also offers the page to an agent of the browser.
 */
export function UiProvider({ children, ...settings }: UiSettings & { children: ReactNode }) {
  const { texts } = settings;
  useEffect(() => {
    if (!("modelContext" in document)) return undefined;
    // Few browsers have an agent, so the others don't load what it needs.
    let stop: (() => void) | undefined;
    let isGone = false;
    inBackground(
      import("./agent.ts").then(({ offerToBrowser }) => {
        if (!isGone) stop = offerToBrowser();
      }),
    );
    return () => {
      isGone = true;
      stop?.();
    };
  }, []);
  const isWide = useIsWide();
  return (
    <UiContext value={settings}>
      <Preferences preferences={[colorScheme]} className="contents">
        {children}
        <Questions />
        <OverlayHost
          toast={{
            // On a phone the way back and the menu are at the top, and nothing is beside them.
            side: isWide ? "top" : "bottom",
            align: "center",
            "aria-label": texts.messages,
            pendingAnnouncement: texts.working,
            children: () => (
              <Toast>
                <ToastTitle />
                <ToastAction />
                <ToastClose aria-label={texts.close}>
                  <X aria-hidden />
                </ToastClose>
                <ToastDescription />
              </Toast>
            ),
          }}
        />
      </Preferences>
    </UiContext>
  );
}
