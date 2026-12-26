export { identifier, literal } from "@repo/fields";

export const allOf = (conditions: readonly string[]) =>
  conditions.length ? conditions.map((condition) => `(${condition})`).join(" AND ") : "1";
