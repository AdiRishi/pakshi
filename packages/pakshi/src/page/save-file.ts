async function fileIn(response: Response) {
  const [, name = "file"] =
    /filename\*=UTF-8''([^;]+)/u.exec(response.headers.get("Content-Disposition") ?? "") ?? [];
  const type = response.headers.get("Content-Type") ?? "";
  return new File([await response.blob()], decodeURIComponent(name), { type });
}

/** Saves a file that the server answered with, as a link to it would. */
export async function saveFile(response: Response) {
  const file = await fileIn(response);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return file;
}
