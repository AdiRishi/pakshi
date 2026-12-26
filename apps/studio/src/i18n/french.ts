/** "de Paul" and "d'Anaïs". */
export const de = (name: string) =>
  /^[aàâeéèêëhiîïoôuùûü]/iu.test(name) ? `d'${name}` : `de ${name}`;
