import { Toast } from "@base-ui/react/toast";
import { CircleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

export const toasts = Toast.createToastManager();

export const ToastProvider = ({ children }: { children: ReactNode }) => (
  <Toast.Provider toastManager={toasts} timeout={6_000}>
    {children}
    <Toast.Portal>
      <Toast.Viewport className="fixed inset-x-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-60 mx-auto flex max-w-sm flex-col gap-2 lg:right-6 lg:bottom-6 lg:left-auto lg:mx-0 lg:w-96">
        <ToastList />
      </Toast.Viewport>
    </Toast.Portal>
  </Toast.Provider>
);

function ToastList() {
  const { t } = useTranslation("start");
  const { toasts: items } = Toast.useToastManager();
  return items.map((toast) => (
    <Toast.Root
      key={toast.id}
      toast={toast}
      swipeDirection={["right", "down"]}
      className="on-rail bg-rail-raised text-rail-ink shadow-pop flex items-start gap-3 rounded-xl py-2 pr-2 pl-4 transition duration-200 ease-out data-ending-style:translate-y-2 data-ending-style:opacity-0 data-starting-style:translate-y-2 data-starting-style:opacity-0"
    >
      {toast.type === "error" && (
        <CircleAlert aria-hidden className="text-rail-badge mt-2 size-4 shrink-0" />
      )}
      <div className="min-w-0 flex-1 py-1.5">
        <Toast.Title className="text-base font-medium wrap-anywhere" />
        <Toast.Description className="text-rail-muted mt-0.5 text-sm whitespace-pre-line" />
      </div>
      <Toast.Action className="hover:bg-ink/20 h-9 shrink-0 rounded-md px-2.5 font-medium underline underline-offset-4" />
      <Toast.Close
        aria-label={t("common.close")}
        className="text-rail-muted hover:text-rail-ink grid size-9 shrink-0 place-items-center rounded-md"
      >
        <X aria-hidden className="size-4" />
      </Toast.Close>
    </Toast.Root>
  ));
}
