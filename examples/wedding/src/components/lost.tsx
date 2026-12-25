import { Link } from "@tanstack/react-router";

import { languages } from "../wedding";
import { words } from "../words";
import { Scene } from "./art";

export const Lost = () => (
  <main className="bg-mist relative flex min-h-dvh flex-col justify-between">
    <div className="mx-auto grid w-full max-w-5xl gap-10 px-5 pt-16 md:grid-cols-2">
      {languages.map((language) => (
        <div key={language} lang={language}>
          <h1 className="text-4xl">{words[language].notFound}</h1>
          <p className="my-4 max-w-[45ch]">{words[language].notFoundMore}</p>
          <Link to="/$language" params={{ language }}>
            {words[language].toFront}
          </Link>
        </div>
      ))}
    </div>
    <Scene className="mt-10 h-80 w-full" />
  </main>
);
