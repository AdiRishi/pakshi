import type { StoredImage } from "@repo/definition/wire";

import { Button } from "../../components/button.tsx";
import { Dialog, DialogActions } from "../../components/dialog.tsx";
import { words as fieldWords } from "../../fields/words.ts";
import { useWords } from "../../i18n/words.ts";
import { words } from "./variant-words.ts";

interface ChoosePictureProps {
  /** Such as "Moss". */
  name: string;
  pictures: readonly StoredImage[];
  chosen: StoredImage | undefined;
  onChoose: (image: StoredImage | null) => void;
  onClose: () => void;
}

/** One of the pictures that the product has already, for everything in a colour. */
export function ChoosePicture({ name, pictures, chosen, onChoose, onClose }: ChoosePictureProps) {
  const labels = useWords(words);
  const fieldText = useWords(fieldWords);
  const choose = (image: StoredImage | null) => {
    onChoose(image);
    onClose();
  };
  return (
    <Dialog
      open
      title={labels.pictureOf(name)}
      description={pictures.length ? labels.pictureHelp : labels.noPictures}
      onClose={onClose}
    >
      <ul className="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-4">
        {pictures.map((image, index) => (
          <li key={image.id}>
            <button
              type="button"
              aria-pressed={image.id === chosen?.id}
              aria-label={image.alt || labels.pictureNumber(index + 1)}
              onClick={() => choose(image)}
              className="aria-pressed:ring-accent hover:ring-control block w-full rounded-xl p-1 ring-2 ring-transparent"
            >
              <img
                src={image.url}
                alt=""
                className="bg-wash aspect-square w-full rounded-lg object-cover"
              />
            </button>
          </li>
        ))}
      </ul>
      <DialogActions>
        <Button onClick={onClose}>{fieldText.cancel}</Button>
        {chosen && <Button onClick={() => choose(null)}>{labels.noPicture}</Button>}
      </DialogActions>
    </Dialog>
  );
}
