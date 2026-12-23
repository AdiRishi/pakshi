import { useBlocker, useRouter } from "@tanstack/react-router";
import { use, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { AuthLinkGuard, type LinkGuard } from "../auth/link.ts";
import { Button } from "./button.tsx";
import { Dialog, DialogActions } from "./dialog.tsx";

export function LeaveGuard({ dirty, help }: { dirty: boolean; help: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  const guards = use(AuthLinkGuard);
  const [pending, setPending] = useState<() => void>();
  useEffect(() => {
    if (!dirty || !guards) return;
    const guard: LinkGuard = {
      location() {
        const { href, state } = router.history.location;
        // A fragment navigation created a new entry. TanStack reloads on a zero-distance rollback.
        return {
          href: router.history.createHref(href),
          state: { ...state, __TSR_index: state.__TSR_index + 1 },
        };
      },
      confirm: (open) => setPending(() => open),
    };
    guards.add(guard);
    return () => {
      guards.delete(guard);
    };
  }, [dirty, guards, router]);

  const { status, proceed, reset } = useBlocker({
    shouldBlockFn: () => dirty,
    enableBeforeUnload: () => dirty,
    withResolver: true,
  });
  function stay() {
    if (pending) router.history.back({ ignoreBlocker: true });
    setPending(undefined);
    reset?.();
  }
  function leave() {
    if (!pending) return proceed?.();
    history.replaceState(null, "", location.pathname + location.search);
    pending();
  }
  return (
    <Dialog
      open={!!pending || status === "blocked"}
      modal="alert"
      onClose={stay}
      title={t("leave.title")}
      description={help}
    >
      <DialogActions>
        <Button onClick={leave}>{t("leave.leave")}</Button>
        <Button variant="primary" onClick={stay}>
          {t("leave.stay")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
