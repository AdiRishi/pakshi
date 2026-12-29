import { Link } from "@tanstack/react-router";

import { type Language, words } from "../languages";
import type { Teaser } from "../stories";
import { Register } from "./stories";

export function StoryList({
  stories,
  older,
  language,
}: {
  stories: readonly Teaser[];
  older: string | null;
  language: Language;
}) {
  return (
    <>
      {stories.length === 0 && <p>{words[language].noStories}</p>}
      <Register stories={stories} edition={language} detailed />
      {older && (
        <p>
          <Link className="older" to="." search={{ after: older }}>
            {words[language].older}
          </Link>
        </p>
      )}
    </>
  );
}
