import type { Language } from "./wedding";

const phone = (number: string) => number.replaceAll(" ", "\u00a0");

const en = {
  switchTo: "Po polsku",
  names: "Leela and Tomasz",
  headline: "Leela and Tomasz are getting married",
  welcome:
    "Saturday 19 June 2027, in a barn near Fort William. Three days, three families, one mountain that will be hidden in cloud. Bring a raincoat and shoes that can dance.",
  yourLink:
    "You answer on a page of your own. The link to it is in the email that we sent to your household.",
  lostLink: (number: string) =>
    `Can't find it? Call Meera, Leela's sister, on ${phone(number)}. She knows everything.`,
  goodToKnow: "Good to know",
  map: "Open the map",
  wear: "What to wear",

  dear: (name: string) => `Dear ${name}`,
  hello:
    "You are invited, and we would love to see every one of you. Tell us who comes, and what they eat.",
  until: (day: string) => `You can change your answers until ${day}.`,
  partNames: {
    mehndi: "The mehndi on Friday evening",
    wedding: "The ceremony and dinner on Saturday",
    walk: "The walk on Sunday",
  },
  yes: "Coming",
  no: "Can't come",
  dinner: "Dinner",
  dinners: {
    Lamb: { name: "Lamb", about: "Highland lamb, cooked slowly the Kerala way" },
    Trout: { name: "Trout", about: "Loch trout in a banana leaf, a long way from home" },
    Vegan: { name: "Vegan", about: "Pierogi with potato, coconut and curry leaves" },
  },
  childDinnerName: "Children's dinner",
  childDinner: "Dinner is pasta with tomato sauce, and then ice cream.",
  babyDinner: "There is a high chair. Please bring the dinner that the baby likes.",
  allergies: "Allergies, or anything they can't eat",
  allergiesHint: "Leave it empty if there is nothing.",
  bus: "A seat on the bus",
  busAbout: (left: number) =>
    left === 1
      ? "From Fort William station to the barn on Saturday. One seat is left."
      : `From Fort William station to the barn on Saturday. ${left} seats are left.`,
  busFull: "The bus from Fort William station is full.",
  song: "A song that gets you onto the dance floor",
  songHint: "One for the whole household. Choose it together, or let the loudest one win.",
  send: "Send our answers",
  sending: "Sending…",
  saved: "Thank you! We have your answers.",
  savedMore: "This page stays here. Come back when something changes.",
  problems: {
    closed: (number: string) => `We have stopped counting. Please call Meera on ${phone(number)}.`,
    barnFull: (number: string) =>
      `Nothing is saved yet. The barn is so full that there isn't a place for all of you. Please call Meera on ${phone(number)}, and she will look for one.`,
    busFull:
      "Nothing is saved yet. There aren't enough seats left on the bus. Please ask for fewer, and send your answers again.",
    incomplete:
      "Nothing is saved yet, because an answer is missing. Load this page again and answer for everybody.",
    offline: "This didn't reach us. Check your internet, and press the button again.",
  },
  yourAnswers: "Your answers",
  change: "Change our answers",
  closed: (number: string) =>
    `The counting is over and the cook is shopping. If something changes, call Meera on ${phone(number)}.`,
  noAnswer: "No answer yet",
  hasSeat: "Has a seat on the bus",
  yourSong: "Your song",
  plan: "The plan",

  photos: "Photos",
  photosAbout: "Everybody with an invitation sees these photos, and nobody else.",
  photosOpen: "See everybody's photos, and add yours",
  photosFrom: (day: string) => `You can add photos from ${day}.`,
  noPhotos: "No photos yet. Somebody has to be first.",
  addPhotos: "Add photos",
  addingPhotos: (done: number, all: number) => `Adding ${done} of ${all}…`,
  photoProblem: (name: string) => `${name} couldn't be added.`,
  photoTooLarge: "Photos can have up to 20 MB each.",
  photoLimit: "That was a lot of photos. Please go on in an hour.",
  photoFrom: (name: string) => `Photo from ${name}`,
  morePhotos: "Show more",
  back: "Back to your invitation",

  notFound: "There is only fog here",
  notFoundMore:
    "This page doesn't exist. Open the link from our email again, or start at the front.",
  toFront: "To the front page",

  email: {
    subject: "You are invited: Leela and Tomasz, 19 June 2027",
    invitation:
      "We are getting married in a barn near Fort William, and we want you there.\n\nBehind the link below is the plan, and a few questions: who comes, what they eat, and which song gets them onto the dance floor. You need no password.",
    link: (url: string, day: string) =>
      `This link is only for your household:\n${url}\n\nPlease answer by ${day}.`,
    love: "Leela and Tomasz",
    reminderSubject: "Are you coming? Leela and Tomasz, 19 June",
    reminder: (day: string) =>
      `We haven't heard from all of you yet, and the cook would like to know how many potatoes to buy. Please tell us by ${day}, also if you can't come.`,
  },
};

const pl: typeof en = {
  switchTo: "In English",
  names: "Leela i Tomasz",
  headline: "Leela i Tomasz biorą ślub",
  welcome:
    "Sobota, 19 czerwca 2027, stodoła niedaleko Fort William w Szkocji. Trzy dni, trzy rodziny i jedna góra, która schowa się w chmurach. Weźcie kurtki przeciwdeszczowe i buty do tańca.",
  yourLink: "Odpowiedzi wpisujecie pod własnym linkiem. Jest w mailu, który od nas dostaliście.",
  lostLink: (number) =>
    `Nie możecie go znaleźć? Zadzwońcie do Meery, siostry Leeli: ${phone(number)}. Ona wie wszystko.`,
  goodToKnow: "Dobrze wiedzieć",
  map: "Otwórz mapę",
  wear: "W co się ubrać",

  dear: (name) => `Dzień dobry, ${name}`,
  hello:
    "Zapraszamy Was i bardzo chcemy zobaczyć każdego z Was. Napiszcie nam, kto przyjedzie i co będzie jeść.",
  until: (day) => `Odpowiedzi możecie zmieniać do ${day}.`,
  partNames: {
    mehndi: "Mehndi w piątek wieczorem",
    wedding: "Ślub i kolacja w sobotę",
    walk: "Spacer w niedzielę",
  },
  yes: "Będzie",
  no: "Nie będzie",
  dinner: "Kolacja",
  dinners: {
    Lamb: { name: "Jagnięcina", about: "Szkocka jagnięcina, długo duszona po keralsku" },
    Trout: { name: "Pstrąg", about: "Pstrąg z jeziora w liściu bananowca, daleko od domu" },
    Vegan: { name: "Wegańska", about: "Pierogi z ziemniakami, kokosem i liśćmi curry" },
  },
  childDinnerName: "Kolacja dla dzieci",
  childDinner: "Na kolację jest makaron z sosem pomidorowym, a potem lody.",
  babyDinner: "Będzie krzesełko do karmienia. Prosimy zabrać to, co maluch lubi.",
  allergies: "Alergie albo coś, czego nie wolno jeść",
  allergiesHint: "Jeśli nic takiego nie ma, zostawcie puste.",
  bus: "Miejsce w autobusie",
  busAbout: (left) => `W sobotę z dworca w Fort William do stodoły. Wolne miejsca: ${left}.`,
  busFull: "W autobusie z dworca w Fort William nie ma już miejsc.",
  song: "Piosenka, przy której nie usiedzicie",
  songHint: "Jedna na całą rodzinę. Wybierzcie razem albo niech wygra najgłośniejszy.",
  send: "Wyślij odpowiedzi",
  sending: "Wysyłamy…",
  saved: "Dziękujemy! Mamy Wasze odpowiedzi.",
  savedMore: "Ta strona tu zostaje. Wróćcie, jeśli coś się zmieni.",
  problems: {
    closed: (number) => `Już policzyliśmy gości. Zadzwońcie do Meery: ${phone(number)}.`,
    barnFull: (number) =>
      `Nic nie zostało jeszcze zapisane. Stodoła jest tak pełna, że nie ma miejsca dla Was wszystkich. Zadzwońcie do Meery: ${phone(number)}, a ona poszuka.`,
    busFull:
      "Nic nie zostało jeszcze zapisane. W autobusie nie ma tylu wolnych miejsc. Zaznaczcie mniej i wyślijcie odpowiedzi jeszcze raz.",
    incomplete:
      "Nic nie zostało jeszcze zapisane, bo brakuje odpowiedzi. Otwórzcie stronę jeszcze raz i odpowiedzcie za każdego.",
    offline: "To do nas nie dotarło. Sprawdźcie internet i naciśnijcie przycisk jeszcze raz.",
  },
  yourAnswers: "Wasze odpowiedzi",
  change: "Zmień odpowiedzi",
  closed: (number) =>
    `Goście są policzeni, a kucharz robi zakupy. Jeśli coś się zmieni, zadzwońcie do Meery: ${phone(number)}.`,
  noAnswer: "Jeszcze bez odpowiedzi",
  hasSeat: "Ma miejsce w autobusie",
  yourSong: "Wasza piosenka",
  plan: "Plan",

  photos: "Zdjęcia",
  photosAbout: "Te zdjęcia widzą wszyscy, którzy mają zaproszenie, i nikt poza nimi.",
  photosOpen: "Zobaczcie zdjęcia wszystkich i dodajcie swoje",
  photosFrom: (day) => `Zdjęcia można dodawać od ${day}.`,
  noPhotos: "Nie ma jeszcze zdjęć. Ktoś musi być pierwszy.",
  addPhotos: "Dodaj zdjęcia",
  addingPhotos: (done, all) => `Dodajemy ${done} z ${all}…`,
  photoProblem: (name) => `Nie udało się dodać: ${name}.`,
  photoTooLarge: "Jedno zdjęcie może mieć najwyżej 20 MB.",
  photoLimit: "To było dużo zdjęć. Resztę dodajcie za godzinę.",
  photoFrom: (name) => `Zdjęcie od: ${name}`,
  morePhotos: "Pokaż więcej",
  back: "Wróć do zaproszenia",

  notFound: "Tu jest tylko mgła",
  notFoundMore:
    "Nie ma takiej strony. Otwórzcie jeszcze raz link z naszego maila albo zacznijcie od początku.",
  toFront: "Na stronę główną",

  email: {
    subject: "Zaproszenie: Leela i Tomasz, 19 czerwca 2027",
    invitation:
      "Bierzemy ślub w stodole niedaleko Fort William w Szkocji i chcemy, żebyście z nami byli.\n\nPod linkiem poniżej jest plan i kilka pytań: kto przyjedzie, co będzie jeść i przy jakiej piosence nie usiedzi. Nie potrzebujecie hasła.",
    link: (url, day) => `Ten link jest tylko dla Was:\n${url}\n\nProsimy o odpowiedź do ${day}.`,
    love: "Leela i Tomasz",
    reminderSubject: "Przyjedziecie? Leela i Tomasz, 19 czerwca",
    reminder: (day) =>
      `Nie mamy jeszcze wszystkich Waszych odpowiedzi, a kucharz chce wiedzieć, ile kupić ziemniaków. Napiszcie nam do ${day}, także jeśli nie możecie przyjechać.`,
  },
};

export const words = { en, pl } satisfies Record<Language, typeof en>;
