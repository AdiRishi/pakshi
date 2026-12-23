import { permissions, type Permission } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { isUsed, useSession } from "../session.ts";

export const permissionKeys = {
  "inbox.read": "inboxRead",
  "inbox.manage": "inboxManage",
  "forms.edit": "formsEdit",
  "forms.publish": "formsPublish",
  "content.edit": "contentEdit",
  "content.publish": "contentPublish",
  "media.manage": "mediaManage",
  "team.manage": "teamManage",
} as const satisfies Record<Permission, string>;

/** Managing requests is useless without reading them, so the two move together. */
function toggle(value: readonly Permission[], permission: Permission, on: boolean) {
  const next = new Set(value);
  if (on) next.add(permission);
  else next.delete(permission);
  if (permission === "inbox.manage" && on) next.add("inbox.read");
  if (permission === "inbox.read" && !on) next.delete("inbox.manage");
  return permissions.filter((item) => next.has(item));
}

interface PermissionFieldsProps {
  value: readonly Permission[];
  onChange: (value: Permission[]) => void;
  error: string | undefined;
}

export function PermissionFields({ value, onChange, error }: PermissionFieldsProps) {
  const { t } = useTranslation();
  const session = useSession();
  const used = permissions.filter((permission) => isUsed(session, permission));
  const limited = used.some((permission) => !can(session, permission));
  return (
    <fieldset>
      <legend className="font-medium">{t("team.access")}</legend>
      {limited && <p className="text-muted mt-1">{t("team.notYours")}</p>}
      <div className="mt-3 grid gap-3.5">
        {used.map((permission) => (
          <Checkbox
            key={permission}
            label={t(`team.permission.${permissionKeys[permission]}`)}
            help={t(`team.permissionHelp.${permissionKeys[permission]}`)}
            checked={value.includes(permission)}
            disabled={!can(session, permission)}
            onChange={(on) => onChange(toggle(value, permission, on))}
          />
        ))}
      </div>
      {error && (
        <p role="alert" className="text-danger mt-3">
          {error}
        </p>
      )}
    </fieldset>
  );
}
