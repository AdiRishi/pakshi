export const codeDigits = 6;
/** How long a code works. */
export const codeMinutes = 10;

export const readCode = (written: string) => written.replaceAll(/\D/gu, "");
/** In two groups, because that is easier to read and to type. */
export const showCode = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
