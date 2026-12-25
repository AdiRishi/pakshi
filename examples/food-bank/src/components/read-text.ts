/** What somebody typed or chose in an input, or an empty text. */
export function readText(form: FormData, name: string) {
  const value = form.get(name);
  return value === null || value instanceof File ? "" : value;
}
