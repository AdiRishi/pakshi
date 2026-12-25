/** Whether an email could arrive there. Only sending one shows that it does. */
export const isAddress = (text: string) =>
  text.length <= 254 &&
  /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/u.test(text);
