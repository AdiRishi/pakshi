import { translation } from "@repo/definition/texts";

import type { en } from "./en.ts";

export const mfe = translation<typeof en>()({
  "file.replace": "Ou finn met enn deza. Swazir enn lot pou ranplas li.",
  none: "Sa paz-la pa egziste",
  noneWhy: "Sa sit-la pena kont.",
  signIn: "Konekte",
  signInLead: "Nou pou avoy ou enn kod par imel.",
  signInLeadNew: "Nou pou avoy ou enn kod par imel. Si ou nouvo isi, li kree ou kont osi.",
  isSent:
    "Kikenn fek ranpli enn form lor sa ordinater-la. Kan ou konekte, li pou avoye lor ou nom.",
  waitsForLook:
    "Kikenn fek ranpli enn form lor sa ordinater-la. Kan ou finn konekte, ou kapav get li ek avoy li.",
  notMine: "Pa ti mwa sa. Efas li.",
  email: "Ladres imel",
  emailWrong: "Ekrir enn ladres imel, kouma asha@example.com.",
  emailCode: "Avoy mwa enn kod",
  linkLead: "Sa lien-la konekte ou kouma {email}.",
  or: "ouswa",
  google: "Kontigne avek Google",
  googleFailed: "Koneksion avek Google pa finn marse. Sey ankor, ouswa servi enn kod par imel.",
  passkeyFailed:
    "Koneksion avek enn passkey pa finn marse. Sey ankor, ouswa servi enn kod par imel.",
  passkeyNotAdded: "Nou pa finn kapav azout passkey la. Sey ankor.",
  passkeyAgainWhy:
    "Ou finn konekte depi enn moman. Pou nou sir ki se ou, konekte ankor enn fwa, apre ou kapav azout enn passkey.",
  passkeyTooOften: "Zordi ou finn sey azout enn passkey tro souvan.",
  passkeyTooMany: "Ou deza ena 20 passkey. Efas enn ki ou nepli bizin.",
  passkeyThere: "Sa telefonn ouswa ordinater la deza ena enn passkey pou ou kont.",
  tooMany: "Finn demann tro boukou kod. Rod dernie imel ki nou finn avoye.",
  over: "Sa finn pran tro letan, ouswa kod-la finn deza servi. Rekoumanse.",
  tooManyWrong: "Finn ena tro boukou move kod.",
  wait: {
    one: "Atann {count} minit ek sey ankor.",
    other: "Atann {count} minit ek sey ankor.",
  },
  waitHours: {
    one: "Atann {count} er-tan ek sey ankor.",
    other: "Atann {count} er-tan ek sey ankor.",
  },
  notInvited:
    "{email} pa kapav konekte isi. Servi ladres ki nou konn, ouswa demann nou enn invitasion.",
  codeTitle: "Met ou kod",
  codeLead: {
    one: "Nou finn avoy enn imel lor {email}. So kod marse pou {count} minit.",
    other: "Nou finn avoy enn imel lor {email}. So kod marse pou {count} minit.",
  },
  onlyAccounts:
    "Ena telman boukou kod pe demande aster ki nou avoy enn zis si sa ladres-la ena enn kont isi deza. Ziska lerla, sak kont gagn trwa par zour maximum.",
  onlyOldAccounts:
    "Finn demann telman boukou kod zordi ki nou avoy enn zis si sa ladres-la ena enn kont isi depi plis ki enn zour. Ziska lerla, sak kont gagn trwa par zour maximum.",
  onlyFromHere:
    "Finn demann tro boukou kod pou sa ladres-la zordi. Nou avoy enn lot zis si ou finn deza konekte avan lor sa navigater-la ouswa lor sa rezo-la.",
  elseMinutes: {
    one: "Si okenn imel pa vini, redemann enn kod dan {count} minit.",
    other: "Si okenn imel pa vini, redemann enn kod dan {count} minit.",
  },
  elseHours: {
    one: "Si okenn imel pa vini, redemann enn kod dan {count} er-tan.",
    other: "Si okenn imel pa vini, redemann enn kod dan {count} er-tan.",
  },
  code: "Kod",
  codeHelp: "8 sif ki dan dernie imel. Pa donn zot personn. Si ou pa trouv imel-la, get dan spam.",
  codeWrong: "Sa kod-la pa bon, ouswa li nepli marse.",
  another: "Avoy enn nouvo kod",
  otherAddress: "Servi enn lot ladres",
  detailsTitle: "Enn dernie letap",
  detailsLead: "Nou bizin sa pou fini kont {email}.",
  finish: "Fini",
  signOut: "Dekonekte",
  signOutAsk: "Dekonekte?",
  signOutLead: "Ou pou bizin enn nouvo kod pou revini.",
  stay: "Res konekte",
  account: "Ou kont",
  signedInAs: "Konekte kouma {email}",
  details: "Detay",
  name: "Nom",
  phone: "Nimero telefonn",
  emailLanguage: "Lang pou nou bann imel",
  save: "Anrezistre",
  saved: "Ou bann detay finn anrezistre.",
  detailsChanged: "Ou bann detay finn sanze. Ouver ou kont ankor pou verifie zot avan anrezistre.",
  emailWhy: "Ou konekte avek {email}, ek nou bann imel al laba.",
  newAddressStart: "Sanz ladres",
  newAddressTitle: "Ou nouvo ladres imel",
  newAddressLead:
    "Nou pou avoy enn kod lor la. Ou kont pou ena nouvo ladres-la kan ou finn tap kod-la.",
  newAddress: "Nouvo ladres imel",
  newAddressYes: "Sanz ladres",
  newAddressNo: "Gard mo ladres",
  newAddressTaken:
    "Enn lot dimounn ena sa ladres-la isi. Servi enn lot, ouswa dekonekte ek konekte avek li.",
  newAddressClosed: "Pa kapav konekte isi avek sa ladres-la. Servi enn lot.",
  newAddressKnown:
    "Nou deza konn enn lot dimounn avek sa ladres-la. Servi enn lot, ouswa demann nou.",
  newAddressAgainWhy:
    "Ou finn konekte depi enn moman. Pou nou sir ki se ou, konekte ankor enn fwa, apre ou kapav sanz ou ladres.",
  signingOut: "Dekoneksion",
  everywhereWhy:
    "Si ou ti konekte lor enn telefonn ouswa ordinater ki ou nepli ena, dekonekte partou.",
  everywhere: "Dekonekte partou",
  deleting: "Efas ou kont",
  deletingWhy:
    "Kan ou efas ou kont, ou profil efase pou touletan. Sertin dosie ki lie ar ou kont kapav osi efase pou touletan. Nou kapav gard lezot dosie.",
  delete: "Efas kont",
  deleteTitle: "Efas ou kont?",
  deleteWhy:
    "Enn fwa ki nou finn efas kont {email}, ou pa pou kapav regagn li. Bann dosie ki lie ar ou kont kapav osi efase pou touletan. Efas ou bann linformasion personel kapav pran letan.",
  deleteOrders: "Si ena enn komann ki pankor fini, kitfwa nou pa pou kapav efas ou kont.",
  deletePaid:
    "Si ou ena bann labonnman, zot pou arete. Nou kapav gard istorik bann tranzaksion san ou nom ek ou bann detay kontak.",
  deleteInvoices: "Ou nom ek ou ladres kapav res lor bann faktir ki nou finn deza emet.",
  deleteYes: "Efas pou touletan",
  deleteNo: "Gard mo kont",
  deleteAgain: "Konekte ankor avan",
  deleteAgainWhy:
    "Konekte ankor enn fwa pou nou sir ki se ou. Lerla ou kapav gete ki pou arive si ou efas ou kont.",
  goOn: "Kontigne",
  "mail.code": "{code} se ou kod pou {site}",
  "mail.codeHeading": "Ou kod",
  "mail.codeText": {
    one: "Tap li lor paz ki pe demann li. Li marse pou {count} minit. Si ou gagn enn lot kod, servi dernie-la.",
    other:
      "Tap li lor paz ki pe demann li. Li marse pou {count} minit. Si ou gagn enn lot kod, servi dernie-la.",
  },
  "mail.codeCare":
    "Pa donn li personn. Personn kot {site} pa pou demann ou li.\n\nSi ou pa finn demann enn kod, ou kapav inior sa imel-la.",
  "mail.newAddress": "{code} konfirm ou nouvo ladres pou {site}",
  "mail.newAddressText": {
    one: "Avek sa kod-la, ou kont kot {site} pou gagn sa ladres-la. Tap li lor paz ki pe demann li. Li marse pou {count} minit. Si ou gagn enn lot kod, servi dernie-la.",
    other:
      "Avek sa kod-la, ou kont kot {site} pou gagn sa ladres-la. Tap li lor paz ki pe demann li. Li marse pou {count} minit. Si ou gagn enn lot kod, servi dernie-la.",
  },
  "mail.newAddressCare":
    "Pa donn li personn. Si ou pa finn demann {site} servi sa ladres-la, inior sa imel-la.",
  "mail.passkey": "Ou kont kot {site} ena enn nouvo passkey",
  "mail.passkeyHeading": "Ou ena enn nouvo passkey",
  "mail.passkeyText":
    "Aster ou kapav konekte lor {site} avek lanprint, figir ouswa PIN telefonn ouswa ordinater kot ou finn azout li. Kod par imel ankor marse osi.",
  "mail.passkeyCare": "Si pa ti ou, konekte, efas passkey la dan ou kont, ek dekonekte partou.",
  "mail.replaced": "Ou ladres imel kot {site} finn sanze",
  "mail.replacedHeading": "Ou ladres finn sanze",
  "mail.replacedText":
    "Depi aster nou ekrir lor enn lot ladres, ek sa ladres-la nepli ouver ou kont.",
  "mail.replacedCare": "Si pa ti ou, dir {site} toutswit.",
  "mail.replacedByStaff":
    "Enn dimounn kot {site} finn donn ou kont enn lot ladres le {day}. Depi aster nou ekrir lor sanla, ek sa ladres-la nepli ouver ou kont.",
  "mail.replacedByStaffCare": "Si ou pa ti demann sa, reponn sa imel-la toutswit.",
  "mail.given": "Ou kont kot {site} ena sa ladres-la aster",
  "mail.givenHeading": "Ou kont ena sa ladres-la aster",
  "mail.givenText": "{site} finn sanz li pou ou. Depi aster, konekte avek sa ladres-la.",
  "mail.strangerHeading": "Pena kont pou sa ladres-la",
  "mail.strangerText":
    "Kikenn, kitfwa ou, finn sey konekte lor {site} avek sa ladres-la. Pa tou dimounn kapav ena enn kont laba. Servi ladres ki {site} konn, par exanp sa ki finn gagn enn invitasion, ouswa demann enn invitasion.",
  "mail.strangerCare": "Si sa pa ti ou, ou kapav inior sa imel-la.",
  "mail.invitedHeading": "Bienvini kot {site}",
  "mail.invitedText": "{from} finn kre enn kont pou ou. Konekte kan ou anvi.",
  "mail.signIn": "Konekte",
  "mail.invitedCare": "Si ou pa ti pe atann sa imel-la, ou kapav inior li.",
  "mail.stranger": "Koneksion lor {site}",
  "mail.invited": "Ou ena enn kont kot {site}",
  "mail.byCode":
    "Servi sa ladres imel-la, {email}. Apre ou gagn enn kod par imel, alor ou pa bizin modpas.",
  "mail.byGoogle": "Servi ou kont Google avek sa ladres imel-la, {email}.",
});
