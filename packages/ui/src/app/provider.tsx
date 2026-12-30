import type { Clock } from "@repo/definition/values";
import { Preferences } from "@ui-sdk/react/preferences";
import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast";
import { X } from "lucide-react";
import { useEffect, type ReactNode } from "react";

import { Questions } from "../actions/question.tsx";
import { colorScheme } from "./color-scheme.ts";
import { UiContext, useUi, type UiSettings } from "./context.ts";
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
        {/* Keep the top of the screen clear for navigation on phones. */}
        <ToastRegion
          side={isWide ? "top" : "bottom"}
          align="center"
          aria-label={texts.messages}
          pendingAnnouncement={texts.working}
        >
          {() => (
            <Toast>
              <ToastTitle />
              <ToastAction />
              <ToastClose aria-label={texts.close}>
                <X aria-hidden />
              </ToastClose>
              <ToastDescription />
            </Toast>
          )}
        </ToastRegion>
      </Preferences>
    </UiContext>
  );
}

/** Formats dates and amounts for a site while sharing the app's messages and questions. */
export function UiClock({ clock, children }: { clock: Clock; children: ReactNode }) {
  return (
    <UiContext value={{ ...useUi(), language: clock.locale, timeZone: clock.timeZone }}>
      {children}
    </UiContext>
  );
}
