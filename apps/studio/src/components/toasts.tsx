import { toast } from "@repo/ui";

interface Message {
  type?: "error";
  title: string;
  description?: string | undefined;
  actionProps?: { readonly children: string; readonly onClick: () => void };
}

/** How the pages of before say something. New ones use `toast` of the components. */
export const toasts = {
  add({ type, title, description, actionProps }: Message) {
    const more = {
      ...(description !== undefined && { description }),
      ...(actionProps && {
        action: { label: actionProps.children, onAction: actionProps.onClick },
      }),
    };
    if (type === "error") toast.error(title, more);
    else toast.success(title, more);
  },
  close: () => {
    toast.dismiss();
  },
};
