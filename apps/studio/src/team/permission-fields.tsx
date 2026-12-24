import { permissions, type Permission, type Session } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { can } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { isUsed, useSession } from "../session.ts";

const permissionKeys = {
  "forms.inbox.read": "inboxRead",
  "forms.inbox.manage": "inboxManage",
  "forms.inbox.delete": "inboxDelete",
  "forms.edit": "formsEdit",
  "forms.publish": "formsPublish",
  "content.edit": "contentEdit",
  "content.publish": "contentPublish",
  "media.browse": "mediaBrowse",
  "media.manage": "mediaManage",
  "commerce.manage": "commerceManage",
  "orders.read": "ordersRead",
  "orders.manage": "ordersManage",
  "payments.refund": "paymentsRefund",
  "workflows.manage": "workflowsManage",
  "team.manage": "teamManage",
} as const satisfies Record<Permission, string> & Record<string, string>;

const isTranslated = (permission: string): permission is keyof typeof permissionKeys =>
  Object.hasOwn(permissionKeys, permission);

/** Explains a permission, including those the site's own modules declare. */
export function usePermissionText() {
  const { t } = useTranslation();
  const { modulePermissions } = useSession();
  return (permission: string) =>
    isTranslated(permission)
      ? {
          label: t(`team.permission.${permissionKeys[permission]}`),
          help: t(`team.permissionHelp.${permissionKeys[permission]}`),
        }
      : { label: modulePermissions.find(({ id }) => id === permission)?.label ?? permission };
}

function availablePermissions(session: Session): string[] {
  const builtin = permissions.filter((permission) => isUsed(session, permission));
  return [...builtin, ...session.modulePermissions.map(({ id }) => id)];
}

const reading = new Map([
  ["forms.inbox.manage", "forms.inbox.read"],
  ["forms.inbox.delete", "forms.inbox.read"],
  ["orders.manage", "orders.read"],
  ["jobs.manage", "jobs.read"],
  ["data.delete", "data.manage"],
]);

/** Acting on requests or orders is useless without reading them, so these move together. */
function toggle(value: readonly string[], permission: string, on: boolean) {
  const next = new Set(value);
  if (on) next.add(permission);
  else next.delete(permission);
  const read = reading.get(permission);
  if (on && read) next.add(read);
  if (!on) for (const item of value) if (reading.get(item) === permission) next.delete(item);
  return [...next];
}

interface PermissionFieldsProps {
  value: readonly string[];
  onChange: (value: string[]) => void;
  error: string | undefined;
}

export function PermissionFields({ value, onChange, error }: PermissionFieldsProps) {
  const { t } = useTranslation();
  const session = useSession();
  const describe = usePermissionText();
  const used = availablePermissions(session);
  const limited = used.some((permission) => !can(session, permission));
  return (
    <fieldset>
      <legend className="font-medium">{t("team.access")}</legend>
      {limited && <p className="text-muted mt-1">{t("team.notYours")}</p>}
      <div className="mt-3 grid gap-3.5">
        {used.map((permission) => (
          <Checkbox
            key={permission}
            {...describe(permission)}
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
