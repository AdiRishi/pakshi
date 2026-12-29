import { createFileRoute, notFound, Outlet } from "@tanstack/react-router";

import { Footer, PhotoSwitch } from "../components/footer";
import { Masthead } from "../components/masthead";
import { languages, words } from "../languages";
import { openEdition } from "../pages";

export const Route = createFileRoute("/$language")({
  params: {
    parse: ({ language }) => {
      const edition = languages.find((one) => one === language);
      if (!edition) throw notFound();
      return { language: edition };
    },
  },
  loader: () => openEdition(),
  component: Edition,
});

function Edition() {
  const { language } = Route.useParams();
  const { alert, photos, today } = Route.useLoaderData();
  return (
    <div className={photos === "off" ? "without-photos" : undefined}>
      <a className="skip" href="#content">
        {words[language].skip}
      </a>
      {alert && (
        <div className="alert" lang={alert.language}>
          {alert.url ? <a href={alert.url}>{alert.text}</a> : alert.text}
        </div>
      )}
      <Masthead language={language} today={today} />
      {photos === "off" && (
        <div className="photos-off">
          {words[language].photosOff} <PhotoSwitch language={language} photos={photos} />
        </div>
      )}
      <main id="content">
        <Outlet />
      </main>
      <Footer language={language} photos={photos} />
    </div>
  );
}
