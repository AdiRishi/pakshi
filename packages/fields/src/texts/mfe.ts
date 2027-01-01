import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const mfe = translation<typeof en>()({
  amount: "Ekrir enn montan an {currency} san okenn sign ant bann milye, kouma 1250.",
  amountEach: "Ekrir enn montan pou sak deviz.",
  at: "{place}: {why}",
  atIn: "{place} ({language}): {why}",
  date: "Swazir enn dat.",
  decimals: "Met {most} desimal omaksimom.",
  email: "Ekrir enn ladres imel, kouma asha@example.com.",
  fileGone: "Sa fisie-la nepli la. Swazir li ankor.",
  letters: "Servi let ouswa sif.",
  noPicture: "Swazir enn zimaz, ouswa tir sa parti-la.",
  notHere: "Sa pa kapav servi isi.",
  number: "Ekrir enn nonb san okenn sign ant bann milye, kouma 1250.",
  option: "Swazir enn dan bann opsion.",
  phone: "Ekrir enn nimero telefonn.",
  required: "Ranpli sa, silvouple.",
  skippedTime: "Swazir enn lot ler. Sa ler-la pa egziste kan orloz sanze.",
  subtitles: "Sa fisie-la pena soutit. Swazir enn ki fini par .vtt ouswa .srt.",
  time: "Ekrir enn ler, kouma 18:30.",
  tooFew: "Met omwin {least}. Aster ena {has}.",
  tooFewNone: "Met omwin {least}. Pena okenn ankor.",
  tooLarge: "Sa pa kapav depas {most}.",
  tooLong: "Servi {most} karakter omaksimom. Aster ena {has}.",
  tooMany: "Gard {most} omaksimom. Aster ena {has}.",
  tooSmall: "Sa pa kapav pli tipti ki {least}.",
  url: "Ekrir enn ladres web, kouma https://example.com.",
  wholeNumber: "Ekrir enn nonb antie.",
  yes: "Wi",
  no: "Non",
});
