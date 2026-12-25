import { getRouteApi } from "@tanstack/react-router";
import type { ImageValue } from "pakshi";
import { Image } from "pakshi/react";

import { words } from "../languages";

const edition = getRouteApi("/$language");

/** A reader who saves data gets a link instead, and pays for the photos that they want to see. */
export function Photo({
  image,
  sizes,
  priority,
}: {
  image: ImageValue;
  sizes: string;
  priority?: boolean;
}) {
  const { photos } = edition.useLoaderData();
  const { language } = edition.useParams();
  if (photos === "on") return <Image image={image} sizes={sizes} priority={priority} />;
  return (
    <a className="photo-link" href={image.url}>
      {words[language].showPhoto} {image.alt}
    </a>
  );
}
