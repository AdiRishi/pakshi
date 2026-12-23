import type { PreviewGrant } from "@pakshi/staff";

/**
 * Opens a blank tab that shows one draft on the site. The tab loses its link to Studio before the
 * site loads, and the grant travels in a form body so it stays out of the address and history.
 */
export function openPreviewTab(message: string) {
  const tab = window.open("", "_blank");
  if (!tab) return undefined;
  tab.opener = null;
  tab.document.title = message;
  tab.document.body.textContent = message;
  tab.document.body.style.font = "1rem system-ui, sans-serif";

  return {
    show({ url, token }: PreviewGrant) {
      const form = tab.document.createElement("form");
      form.method = "post";
      form.action = url;
      const field = tab.document.createElement("input");
      field.type = "hidden";
      field.name = "token";
      field.value = token;
      form.append(field);
      tab.document.body.append(form);
      form.submit();
    },
    close: () => tab.close(),
  };
}

export type PreviewTab = NonNullable<ReturnType<typeof openPreviewTab>>;
