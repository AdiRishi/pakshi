import { Toolbar, ToolbarButton, ToolbarSeparator } from "@ui-sdk/react/toolbar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { ReactNode } from "react";

interface ToolsProps {
  label: string;
  children: ReactNode;
}

/** The buttons above a text. They are one stop for the Tab key, and the arrow keys go between them. */
export const Tools = ({ label, children }: ToolsProps) => (
  <Toolbar
    aria-label={label}
    className="bg-background border-border rounded-t-ui sticky top-(--frame-top,0px) z-10 flex flex-wrap items-center gap-0.5 border-0 border-b p-0.5"
  >
    {children}
  </Toolbar>
);

interface ToolProps {
  label: string;
  icon: ReactNode;
  /** Whether the text at the cursor has it. Leave it out for what doesn't stay on. */
  isPressed?: boolean;
  isDisabled?: boolean;
  onAction: () => void;
}

export const Tool = ({ label, icon, isPressed, isDisabled = false, onAction }: ToolProps) => (
  <Tooltip>
    <TooltipTrigger
      render={
        <ToolbarButton
          data-variant="quiet"
          aria-label={label}
          aria-pressed={isPressed}
          disabled={isDisabled}
          // The cursor stays in the text.
          onMouseDown={(event) => event.preventDefault()}
          onClick={onAction}
          className="aria-pressed:bg-muted grid size-8 place-items-center [&_svg]:size-4"
        >
          {icon}
        </ToolbarButton>
      }
    />
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
);

export const ToolSeparator = () => <ToolbarSeparator />;
