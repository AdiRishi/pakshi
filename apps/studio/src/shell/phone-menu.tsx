import { Dialog } from "@base-ui/react/dialog";
import { Link } from "@tanstack/react-router";
import { ExternalLink, LogOut, Settings, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { MenuItems } from "./items.tsx";
import { useMe } from "./me.ts";
import { useSignOut } from "./sign-out.ts";
import { useSite } from "./site.ts";

interface PhoneMenuProps {
  open: boolean;
  onClose: () => void;
}

/** Everything that the bar at the bottom of a phone has no room for. */
export const PhoneMenu = ({ open, onClose }: PhoneMenuProps) => (
  <Dialog.Root
    open={open}
    onOpenChange={(next) => {
      if (!next) onClose();
    }}
  >
    <Dialog.Portal>
      <Dialog.Popup className="on-rail bg-rail text-rail-ink fixed inset-0 z-40 overflow-y-auto overscroll-contain px-3 pt-3 pb-10 transition duration-200 ease-out data-ending-style:translate-y-4 data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0">
        <Everything onClose={onClose} />
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
);

const rowClass =
  "hover:bg-rail-raised flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left [&_svg]:size-4.5";

function Everything({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const site = useSite();
  const me = useMe();
  const signOut = useSignOut();
  return (
    <>
      <div className="flex items-start justify-between gap-3 pb-4 pl-3">
        <Dialog.Title className="pt-2 text-xl font-bold">{site.name}</Dialog.Title>
        <Dialog.Close aria-label={t("common.close")} className="grid size-11 place-items-center">
          <X aria-hidden className="size-5.5" />
        </Dialog.Close>
      </div>
      <div className="grid gap-6">
        <MenuItems onOpen={onClose} />
        <div className="border-rail-raised border-t pt-4">
          <p className="text-rail-muted px-3 pb-1 text-sm">{me.name}</p>
          <a href={site.address} target="_blank" rel="noreferrer" className={rowClass}>
            <ExternalLink aria-hidden />
            {t("shell.seeSite")}
          </a>
          <Link to="/me" onClick={onClose} className={rowClass}>
            <Settings aria-hidden />
            {t("menu.me")}
          </Link>
          <button type="button" onClick={() => signOut.mutate()} className={rowClass}>
            <LogOut aria-hidden />
            {t("shell.signOut")}
          </button>
        </div>
      </div>
    </>
  );
}
