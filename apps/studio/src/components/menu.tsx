import { Menu as BaseMenu } from "@base-ui/react/menu";
import type { ComponentProps, ReactNode } from "react";

export const popupClass =
  "text-ink bg-raised shadow-pop origin-(--transform-origin) rounded-xl transition duration-150 ease-out outline-none data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0";

export const optionClass =
  "flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 outline-none select-none data-disabled:text-muted-foreground data-highlighted:bg-wash lg:min-h-9 [&_svg]:size-4.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground";

type MenuProps = Pick<ComponentProps<typeof BaseMenu.Positioner>, "side" | "align"> & {
  trigger: ComponentProps<typeof BaseMenu.Trigger>["render"];
  /** `false` if what somebody chooses moves the focus itself. */
  finalFocus?: false;
  children: ReactNode;
};

export const Menu = ({
  trigger,
  side = "bottom",
  align = "start",
  finalFocus,
  children,
}: MenuProps) => (
  <BaseMenu.Root>
    <BaseMenu.Trigger render={trigger} />
    <BaseMenu.Portal>
      <BaseMenu.Positioner
        side={side}
        align={align}
        sideOffset={6}
        collisionPadding={8}
        className="z-50 outline-none"
      >
        <BaseMenu.Popup
          finalFocus={finalFocus}
          className={`${popupClass} max-h-(--available-height) min-w-52 overflow-y-auto p-1.5`}
        >
          {children}
        </BaseMenu.Popup>
      </BaseMenu.Positioner>
    </BaseMenu.Portal>
  </BaseMenu.Root>
);

export const MenuSeparator = () => <BaseMenu.Separator className="bg-line mx-2.5 my-1.5 h-px" />;

export const MenuItem = (props: Omit<ComponentProps<typeof BaseMenu.Item>, "className">) => (
  <BaseMenu.Item {...props} className={optionClass} />
);
