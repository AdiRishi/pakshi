import { Button as BaseButton } from "@ui-sdk/react/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { LoaderCircle } from "lucide-react";
import { use } from "react";

import { useUi } from "../app/context.ts";
import { IsReceivingContext } from "../form/unreadable.tsx";
import { isDestructive, type Action, type NeedsPerson } from "./action.ts";
import { runAction } from "./question.tsx";

type ButtonProps = Action & {
  /** `solid` is for the one thing that somebody came to do. A page has at most one. */
  variant?: "solid" | "outline" | "quiet";
  /** Shows only the icon, and the label as a hint. */
  isIconOnly?: boolean;
};

/** A button, or a link that looks like one. */
export function Button({ variant = "outline", isIconOnly = false, ...action }: ButtonProps) {
  const { texts, explain } = useUi();
  const { label, about, icon, isDisabled = false } = action;
  const heard = about === undefined ? undefined : `${label}: ${about}`;
  const isLink = "link" in action;
  const look = isLink || !isDestructive(action.asks?.kind) ? variant : "destructive";
  const button = (
    <BaseButton
      data-variant={look}
      disabled={isDisabled}
      pendingAnnouncement={texts.working}
      aria-label={heard ?? (isIconOnly ? label : undefined)}
      {...(isLink
        ? { render: action.link }
        : { type: "button", onClick: () => runAction(action, explain) })}
    >
      {({ pending }) => (
        <>
          {pending ? <LoaderCircle aria-hidden className="animate-spin" /> : icon}
          {/* The theme takes a button with a name and nothing beside its icon for one without text. */}
          {!isIconOnly && <span>{label}</span>}
        </>
      )}
    </BaseButton>
  );
  if (!isIconOnly) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

interface SubmitButtonProps {
  label: string;
  isBusy: boolean;
  needsPerson?: NeedsPerson | undefined;
}

/** Sends the form around it. Only forms render it, so none is without its mark. */
export function SubmitButton({ label, isBusy: isSaving, needsPerson }: SubmitButtonProps) {
  const isReceiving = use(IsReceivingContext);
  const isBusy = isSaving || isReceiving;
  return (
    <BaseButton
      type="submit"
      data-variant={isDestructive(needsPerson?.kind) ? "destructive" : "solid"}
      data-agent-confirm={needsPerson?.consequence}
      onKeyDown={(event) => {
        // Enter in a field leads here, and whoever still holds it down hasn't pressed this yet.
        if (needsPerson && event.repeat) event.preventDefault();
      }}
      disabled={isBusy}
      focusableWhenDisabled
      aria-busy={isBusy}
    >
      {isBusy && <LoaderCircle aria-hidden className="animate-spin" />}
      {label}
    </BaseButton>
  );
}
