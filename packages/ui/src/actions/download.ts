interface FileToDownload {
  /** Such as "orders.csv". */
  readonly name: string;
  /** Such as "text/csv". */
  readonly type: string;
  readonly content: BlobPart;
}

/** Hands a file to the browser, as a press on a link to it would. */
export function download({ name, type, content }: FileToDownload) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
