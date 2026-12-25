import { getRouteApi } from "@tanstack/react-router";
import type { ImageValue } from "pakshi";
import { Image } from "pakshi/react";

import { words } from "../languages";

/**
 * How wide the photo is on a phone, for `sizes`. It says half of the truth, so that a sharp screen
 * takes the file with 640 pixels and not the one with 1280, which weighs three times as much.
 */
export const onPhones = "50vw";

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
