export { type NewCookie, writeCookie } from "@repo/definition/wire";
export { attributes, Html, html, inBold, type Part } from "./html.ts";
export { sayClosed } from "./page/closed.ts";
export { goOn, leave, show, type Page, answerScript } from "./page/answers.ts";
export { button, form, formParts, hidden, notice } from "./page/forms.ts";
export { ifReadable, inkOn, isLight, isSeen, palettesFor } from "./palette.ts";
export { pageRoutes, type PageRoute } from "./page/routes.ts";
export { textIn } from "./page/typed.ts";
export { cameFrom, inLanguage, returnAddress, type Visit } from "./page/visit.ts";
