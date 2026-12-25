/** People read the name on a page that anybody can link to, so it can't hold a sentence with a link. */
const longest = 80;

/** Whether the page of `pakshi login` shows this as the name of a computer. */
export const isComputerName = (name: string) =>
  name.length <= longest && /^[\p{L}\p{N}._ -]+$/u.test(name);

/** The closest name that the page shows. */
export const toComputerName = (hostname: string) =>
  hostname.replaceAll(/[^\p{L}\p{N}._ -]/gu, "").slice(0, longest) || "a computer";
