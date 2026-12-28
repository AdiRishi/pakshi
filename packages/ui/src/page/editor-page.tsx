import { Resizable, ResizableHandle, ResizablePanel } from "@ui-sdk/react/resizable";
import { Eye, EyeOff, PenLine } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "../actions/button.tsx";
import { useUi } from "../app/context.ts";
import { useBarHeight } from "../app/use-bar-height.ts";
import { windowHook } from "../app/use-is-wide.ts";
import { Saving } from "../form/saving.tsx";
import { PageHeader, type PageProps } from "./page.tsx";
import { Readable } from "./readable.tsx";

const usePreviewRoom = windowHook("(width >= 80rem)");

/**
 * What an editor shows: the fields, and the page of the website beside them or, in a narrow window,
 * in their place. `startsBeside` is for what somebody arranges rather than writes.
 */
export function useEditorView({ startsBeside }: { startsBeside: boolean }) {
  const hasRoom = usePreviewRoom();
  // A window that gets narrower must not take away the field that somebody types in.
  const [isBeside, setIsBeside] = useState(startsBeside);
  const [isInstead, setIsInstead] = useState(false);
  const isOpen = hasRoom ? isBeside : isInstead;
  return {
    shows: !isOpen ? "fields" : hasRoom ? "both" : "preview",
    toggle: () => (hasRoom ? setIsBeside(!isBeside) : setIsInstead(!isInstead)),
    /** For a press on the page of the website, whose field somebody wants to see. */
    showFields: () => setIsInstead(false),
  } as const;
}

interface EditorPageProps extends Pick<
  PageProps,
  "title" | "back" | "state" | "facts" | "actions" | "more" | "saving" | "children"
> {
  view: ReturnType<typeof useEditorView>;
  /** What stays on the screen while somebody scrolls, such as the languages. */
  tools?: ReactNode;
  /** The page of the website. It begins when somebody first wants to see it, and then goes on. */
  preview?: ReactNode;
}

/** A page for writing something that has a page on the website. */
export function EditorPage({
  title,
  back,
  state,
  facts,
  actions,
  more,
  saving,
  view,
  tools,
  preview,
  children,
}: EditorPageProps) {
  const { texts } = useUi();
  const id = useId();
  const hasPreview = preview !== undefined;
  const shows = hasPreview ? view.shows : "fields";
  const [hasBegun, setHasBegun] = useState(false);
  if (hasPreview && shows !== "fields" && !hasBegun) setHasBegun(true);

  /** The field that somebody was in when they pressed the button that hides it. */
  const field = useRef<HTMLElement>(null);
  const top = useRef(0);
  const button = useRef<HTMLSpanElement>(null);
  const toolsRow = useBarHeight("--tools-height");
  const isPreviewAlone = shows === "preview";
  const wasAlone = useRef(false);
  useLayoutEffect(() => {
    if (wasAlone.current && !isPreviewAlone) {
      scrollTo({ top: top.current, behavior: "instant" });
      field.current?.focus({ preventScroll: true });
    }
    wasAlone.current = isPreviewAlone;
  }, [isPreviewAlone]);

  const { label, Icon } = {
    fields: { label: texts.editor.preview, Icon: Eye },
    both: { label: texts.editor.hidePreview, Icon: EyeOff },
    preview: { label: texts.editor.write, Icon: PenLine },
  }[shows];

  return (
    <Readable labelledBy={id} className="w-full">
      <title>{title}</title>
      <Resizable autoSaveId="pakshi-editor" className="ui-editor" data-shows={shows}>
        <ResizablePanel
          id="editor-fields"
          defaultSize={42}
          minSize="24rem"
          className="ui-editor-fields"
        >
          <Saving {...saving}>
            <PageHeader {...{ id, title, back, state, facts, actions, more }} />
            {(tools !== undefined || hasPreview) && (
              <div ref={toolsRow} className="ui-editor-tools">
                {tools}
                {hasPreview && (
                  <span ref={button} className="ms-auto">
                    <Button
                      label={label}
                      icon={<Icon aria-hidden />}
                      onAction={() => {
                        if (!isPreviewAlone) top.current = scrollY;
                        view.toggle();
                      }}
                    />
                  </span>
                )}
              </div>
            )}
            <div
              className="ui-editor-content"
              onFocus={({ target }) => {
                field.current = target;
              }}
              onBlur={({ relatedTarget }) => {
                // Safari doesn't say that a button has the focus.
                if (relatedTarget && !button.current?.contains(relatedTarget)) field.current = null;
              }}
            >
              {children}
            </div>
          </Saving>
        </ResizablePanel>
        {hasPreview && hasBegun && (
          <>
            <ResizableHandle aria-label={texts.editor.divider} disabled={shows !== "both"} />
            <ResizablePanel
              id="editor-preview"
              defaultSize={58}
              minSize="20rem"
              className="ui-editor-preview"
            >
              <div>{preview}</div>
            </ResizablePanel>
          </>
        )}
      </Resizable>
    </Readable>
  );
}
