import { Menu as BaseMenu } from "@base-ui/react/menu";
import type { ComponentProps, ReactNode } from "react";

export const menuItemClass =
  "flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 outline-none select-none data-disabled:text-muted data-highlighted:bg-mist lg:min-h-9 [&_svg]:size-4 [&_svg]:text-muted";

type MenuProps = Pick<ComponentProps<typeof BaseMenu.Positioner>, "side" | "align"> & {
  trigger: ComponentProps<typeof BaseMenu.Trigger>["render"];
  children: ReactNode;
};

export function Menu({ trigger, side = "bottom", align = "start", children }: MenuProps) {
  return (
    <BaseMenu.Root>
      <BaseMenu.Trigger render={trigger} />
      <BaseMenu.Portal>
        <BaseMenu.Positioner
          side={side}
          align={align}
          sideOffset={6}
          collisionPadding={8}
          className="z-40 outline-none"
        >
          <BaseMenu.Popup className="text-ink shadow-pop max-h-(--available-height) min-w-52 origin-(--transform-origin) overflow-y-auto rounded-xl bg-white p-1.5 transition duration-150 ease-out outline-none data-ending-style:scale-97 data-ending-style:opacity-0 data-starting-style:scale-97 data-starting-style:opacity-0">
            {children}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

export function MenuSeparator() {
  return <BaseMenu.Separator className="bg-line mx-2.5 my-1.5 h-px" />;
}

export function MenuItem(props: Omit<ComponentProps<typeof BaseMenu.Item>, "className">) {
  return <BaseMenu.Item {...props} className={menuItemClass} />;
}
