import type { StoredImage } from "@repo/definition/wire";
import { useTranslation } from "react-i18next";

import { Button } from "../../components/button.tsx";
import { Dialog, DialogActions } from "../../components/dialog.tsx";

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
  const { t } = useTranslation();
  const choose = (image: StoredImage | null) => {
    onChoose(image);
    onClose();
  };
  return (
    <Dialog
      open
      title={t("product.pictureOf", { name })}
      description={t(pictures.length ? "product.pictureHelp" : "product.noPictures")}
      onClose={onClose}
    >
      <ul className="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-4">
        {pictures.map((image, index) => (
          <li key={image.id}>
            <button
              type="button"
              aria-pressed={image.id === chosen?.id}
              aria-label={image.alt || t("product.pictureNumber", { number: index + 1 })}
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
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        {chosen && <Button onClick={() => choose(null)}>{t("product.noPicture")}</Button>}
      </DialogActions>
    </Dialog>
  );
}
