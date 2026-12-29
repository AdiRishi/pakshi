import { Link } from "@tanstack/react-router";

import { languages } from "../wedding";
import { words } from "../words";
import { Art } from "./art";

export const Lost = () => (
  <main className="bg-mist relative flex min-h-dvh flex-col justify-between overflow-hidden">
    <div className="relative z-10 mx-auto grid w-full max-w-6xl gap-12 px-5 pt-16 sm:px-8 md:grid-cols-2 md:pt-28">
      {languages.map((language) => (
        <div key={language} lang={language}>
          <h1 className="text-5xl sm:text-6xl">{words[language].notFound}</h1>
          <p className="my-5 max-w-[45ch] text-xl">{words[language].notFoundMore}</p>
          <Link to="/$language" params={{ language }} className="inline-block py-2 text-xl">
            {words[language].toFront}
          </Link>
        </div>
      ))}
    </div>
    <Art
      of="glen"
      className="relative left-1/2 h-auto w-[max(100%,60rem)] -translate-x-1/2 mask-[linear-gradient(transparent_10%,#000)] opacity-35 blur-[3px]"
    />
  </main>
);
