export { languageInAddress } from "./texts/address.ts";
export { type Say, type Texts, staffTexts, visitorTexts } from "./texts/catalogue.ts";
export { checkTexts, untranslatedTexts } from "./texts/check.ts";
export {
  chooseLanguage,
  inEnglish,
  languageOfPage,
  localeOfPage,
  ours,
  pickLanguage,
  readerOf,
} from "./texts/choose.ts";
export { offline } from "./texts/offline.ts";
export type { Reader, Said, Sentence, SiteTexts, Value } from "./texts/said.ts";
export {
  isPlural,
  type Places,
  placesIn,
  type Text,
  type TextFile,
  translation,
} from "./texts/text.ts";
export { directionOf, fillIn, findText, textNamed, textsOfVisitors, write } from "./texts/write.ts";
