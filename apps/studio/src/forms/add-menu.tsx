import type { Control } from "@pakshi/staff";
import { Fragment, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { Menu, MenuItem, MenuSeparator } from "../components/menu.tsx";
import { controlIcons, groupControls } from "./controls.ts";

type AddMenuProps = Pick<ComponentProps<typeof Menu>, "trigger" | "align"> & {
  controls: readonly Control[];
  onAdd: (control: Control) => void;
};

export function AddMenu({ controls, onAdd, ...menu }: AddMenuProps) {
  const { t } = useTranslation();
  return (
    <Menu {...menu}>
      {groupControls(controls).map((group, index) => (
        <Fragment key={group[0]}>
          {index > 0 && <MenuSeparator />}
          {group.map((control) => {
            const Icon = controlIcons[control];
            return (
              <MenuItem key={control} onClick={() => onAdd(control)}>
                <Icon aria-hidden />
                {t(`forms.control.${control}`)}
              </MenuItem>
            );
          })}
        </Fragment>
      ))}
    </Menu>
  );
}
