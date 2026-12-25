/** Hands a file to the browser, as a press on a link to it would. */
export function download({ name, csv }: { readonly name: string; readonly csv: string }) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
