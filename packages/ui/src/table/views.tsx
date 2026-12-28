import { SegmentedControl, SegmentedControlItem } from "@ui-sdk/react/segmented-control";
import clsx from "clsx";
import { useState } from "react";

import { Button } from "../actions/button.tsx";
import { ActionMenu } from "../actions/menu.tsx";
import { useUi } from "../app/context.ts";
import { CheckField, SelectField } from "../form/choice-field.tsx";
import { FormDialog } from "../form/form-dialog.tsx";
import { TextField } from "../form/text-field.tsx";
import { useForm } from "../form/use-form.ts";
import { isViewChanged, openView, type KeptView, type ListView, type SavedView } from "./view.ts";

// scrollIntoView would also move the page away from the row someone just returned to.
function revealView(item: HTMLElement | null) {
  const strip = item?.parentElement;
  if (!strip || !item) return undefined;
  const reveal = () => {
    const bounds = strip.getBoundingClientRect();
    const { left, right } = item.getBoundingClientRect();
    if (left < bounds.left) strip.scrollLeft += Math.floor(left - bounds.left);
    else if (right > bounds.right) strip.scrollLeft += Math.ceil(right - bounds.right);
  };
  reveal();
  const observer = new ResizeObserver(reveal);
  observer.observe(strip);
  // Counts on earlier views can move the active one without changing its width.
  for (const view of strip.querySelectorAll('[role="radio"]')) observer.observe(view);
  return () => observer.disconnect();
}

export interface ViewsProps {
  views: readonly SavedView[];
  view: ListView;
  onView: (view: ListView) => void;
  /** Stores what the list shows now under a new name, and gives back the view that this makes. */
  onSaveView?:
    | ((
        view: KeptView,
        about: { readonly name: string; readonly isCounted: boolean },
      ) => Promise<SavedView>)
    | undefined;
  /** Gives it another name, or shows and hides its number. */
  onRenameView?:
    | ((id: string, about: { readonly name: string; readonly isCounted: boolean }) => Promise<void>)
    | undefined;
  onReplaceView?: ((id: string, view: KeptView) => Promise<void>) | undefined;
  onDeleteView?: ((id: string) => Promise<void>) | undefined;
}

/** The saved views of a list, side by side, and what to do with a changed one. */
export function Views({
  views,
  view,
  onView,
  onSaveView,
  onRenameView,
  onReplaceView,
  onDeleteView,
}: ViewsProps) {
  const { language, texts } = useUi();
  const { id: _, ...kept } = view;
  const [isNaming, setIsNaming] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const form = useForm({
    saved: { name: "", isCounted: false },
    required: ["name"],
    save: async (about) => {
      if (onSaveView) onView(openView(await onSaveView(kept, about)));
    },
  });
  const open = views.find(({ id }) => id === view.id);
  const naming = useForm({
    saved: { name: open?.name ?? "", isCounted: open?.isCounted ?? false },
    required: ["name"],
    save: async (about) => {
      if (open) await onRenameView?.(open.id, about);
    },
  });
  const isChanged = isViewChanged(view, open);
  const next = views.find(({ id }) => id !== view.id);
  // Views that belong together have one place, which is that of the open one.
  const shown = views.filter(({ id, group }) => {
    const all = group ? views.filter((one) => one.group?.name === group.name) : [];
    return !group || id === (all.find((one) => one.id === view.id) ?? all[0])?.id;
  });
  return (
    <div
      className={clsx(
        "ui-views-row flex items-center gap-2 pe-(--ui-inset) print:hidden",
        // On a phone, the two buttons would leave room for one name.
        isChanged && onSaveView && "@max-xl:flex-wrap @max-xl:pb-2.5 @max-xl:[&>.ui-views]:w-full",
      )}
    >
      <SegmentedControl
        aria-label={texts.table.views}
        value={view.id}
        onValueChange={(id) => {
          const next = views.find((one) => one.id === id);
          if (next) onView(openView(next));
        }}
        className="ui-views"
      >
        {shown.map(({ id, name, count, group }) => (
          <SegmentedControlItem
            key={id}
            value={id}
            ref={view.id === id ? revealView : undefined}
            data-line
          >
            {group?.name ?? name}
            {/* An agent finds a view by its name alone, so the number isn't in the text. */}
            {count !== undefined && <span data-count={count.toLocaleString(language)} />}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
      <div className="ms-auto flex gap-1">
        {isChanged && open && (
          <Button
            variant="quiet"
            label={texts.table.resetView}
            onAction={() => onView(openView(open))}
          />
        )}
        {isChanged && onSaveView && (
          <Button label={texts.table.saveView} onAction={() => setIsNaming(true)} />
        )}
        {open?.canChange && (
          <ActionMenu
            variant="quiet"
            label={texts.table.viewActions(open.name)}
            groups={[
              onRenameView
                ? [{ label: texts.table.renameView, onAction: () => setIsRenaming(true) }]
                : [],
              onReplaceView && isChanged
                ? [{ label: texts.table.replaceView, onAction: () => onReplaceView(open.id, kept) }]
                : [],
              onDeleteView
                ? [
                    {
                      label: texts.table.deleteView,
                      onAction: async () => {
                        await onDeleteView(open.id);
                        if (next) onView(openView(next));
                      },
                      asks: {
                        kind: "delete",
                        question: texts.table.deleteViewQuestion(open.name),
                        consequence: texts.table.deleteViewConsequence,
                        confirm: texts.table.deleteViewConfirm,
                      },
                    },
                  ]
                : [],
            ]}
          />
        )}
      </div>
      <FormDialog
        form={form}
        isOpen={isNaming}
        onOpenChange={setIsNaming}
        title={texts.table.saveView}
        description={texts.table.saveViewHint}
        submit={texts.table.saveViewConfirm}
        done={texts.table.viewSaved}
      >
        <TextField label={texts.table.viewName} maxLength={60} {...form.field("name")} />
        <CheckField label={texts.table.countView} {...form.field("isCounted")} />
      </FormDialog>
      <FormDialog
        form={naming}
        isOpen={isRenaming}
        onOpenChange={setIsRenaming}
        title={texts.table.renameView}
        submit={texts.table.saveViewConfirm}
        done={texts.table.viewSaved}
      >
        <TextField label={texts.table.viewName} maxLength={60} {...naming.field("name")} />
        <CheckField label={texts.table.countView} {...naming.field("isCounted")} />
      </FormDialog>
    </div>
  );
}

/** Which one of the views that belong together. It stands below the row with all of them. */
export function GroupChoice({
  views,
  view,
  onView,
}: Pick<ViewsProps, "views" | "view" | "onView">) {
  const { texts } = useUi();
  const group = views.find(({ id }) => id === view.id)?.group;
  if (!group) return null;
  const all = views.flatMap((one) => (one.group?.name === group.name ? [one] : []));
  return (
    <SelectField
      label={texts.table.choiceOf(group.name)}
      isLabelHidden
      choices={all.map((one) => ({ value: one.id, label: one.group?.choice ?? one.name }))}
      value={view.id}
      onChange={(id) => {
        const next = all.find((one) => one.id === id);
        if (next) onView(openView(next));
      }}
    />
  );
}
