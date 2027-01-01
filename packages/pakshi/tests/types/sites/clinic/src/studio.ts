import type { StudioProps } from "pakshi/studio";

export function useEnquiries({ openAction, useReport }: StudioProps, name: string, id: string) {
  openAction("enquiries", id, name, { sent: true });
  const email = useReport(name).data?.rows[0]?.email;
  return typeof email === "string" ? email : null;
}
