import { createFileRoute, notFound, Outlet, useLocation } from "@tanstack/react-router";

import { Flag } from "../components/flag";
import { Footer, PhotoSwitch } from "../components/footer";
import { Masthead } from "../components/masthead";
import { languages, otherThan, words } from "../languages";
import { openEdition } from "../pages";

export const Route = createFileRoute("/$language")({
  params: {
    parse: ({ language }) => {
      const edition = languages.find((one) => one === language);
      if (!edition) throw notFound();
      return { language: edition };
    },
  },
  loader: ({ params }) => openEdition({ data: params }),
  component: Edition,
});

function Edition() {
  const { language } = Route.useParams();
  const { alert, photos, today } = Route.useLoaderData();
  const { href } = useLocation();
  const other = otherThan(language);
  return (
    <div className={photos === "off" ? "without-photos" : undefined}>
      <a className="skip" href="#content">
        {words[language].skip}
      </a>
      {alert && (
        <div className="alert" lang={alert.language}>
          <Flag name="uniform" />
          {alert.slug ? (
            <a href={`/${language}/articles/${alert.slug}`}>{alert.text}</a>
          ) : (
            alert.text
          )}
        </div>
      )}
      <Masthead language={language} today={today} />
      <div className="under-masthead">
        <a href={href.replace(/^\/\w+/, `/${other}`)} lang={other} hrefLang={other}>
          {words[language].otherEdition}
        </a>
        {photos === "off" && (
          <div>
            {words[language].photosOff} <PhotoSwitch language={language} photos={photos} />
          </div>
        )}
      </div>
      <main id="content">
        <Outlet />
      </main>
      <Footer language={language} photos={photos} />
    </div>
  );
}
