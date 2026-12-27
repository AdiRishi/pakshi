import type { Staff } from "@repo/module/runtime";

export const staffForSite = ({ id, name, email, permissions }: Staff) => ({
  id,
  name,
  email,
  permissions,
});
