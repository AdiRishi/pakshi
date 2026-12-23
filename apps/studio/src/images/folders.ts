/** A path such as "Walks/2027" nests folders. Stray slashes and spaces are typing slips. */
export function cleanFolder(text: string) {
  return text
    .split(/[/\\]/)
    .map((part) => part.replaceAll(/\p{Cc}+/gu, " ").trim())
    .filter((part) => !/^\.{0,2}$/.test(part))
    .join("/");
}

export function folderLabel(folder: string) {
  return folder.replaceAll("/", " / ");
}
