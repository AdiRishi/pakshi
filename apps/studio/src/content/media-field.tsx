import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, X } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { describeError } from "../api.ts";
import { Button, buttonClass, IconButton } from "../components/button.tsx";
import { imageQuery } from "../images/data.ts";
import { Thumbnail } from "../images/photo.tsx";
import { ImagePicker } from "../images/picker.tsx";
import type { InputOf } from "./inputs.ts";
import { useScope, type Amend } from "./scope.ts";

interface MediaFieldProps {
  label: string;
  input: InputOf<"media">;
  onChange: (amend: Amend) => void;
}

export function MediaField({ label, input, onChange }: MediaFieldProps) {
  const { t } = useTranslation();
  const { readOnly } = useScope();
  const [picking, setPicking] = useState(false);
  const choose = useRef<HTMLDivElement>(null);
  const id = input.value;
  const set = (value: string) => onChange(() => ({ ...input, value }));
  const action = t(id ? "content.changeImage" : "content.chooseImage");

  return (
    <div className="grid grid-cols-1 gap-2">
      {!id && readOnly && <p className="text-muted">{t("content.noImage")}</p>}
      {id && (
        <Chosen
          id={id}
          onRemove={
            readOnly
              ? undefined
              : () => {
                  set("");
                  choose.current?.querySelector("button")?.focus();
                }
          }
        />
      )}
      {!readOnly && (
        <div ref={choose}>
          <Button aria-label={`${label}, ${action}`} onClick={() => setPicking(true)}>
            {action}
          </Button>
        </div>
      )}
      {picking && (
        <ImagePicker
          title={t("content.chooseImage")}
          field={label}
          chosen={id}
          onPick={set}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

function Chosen({ id, onRemove }: { id: string; onRemove: (() => void) | undefined }) {
  const { t } = useTranslation();
  const { data: image, error } = useQuery(imageQuery(id));
  const name = image?.name ?? t("content.image");
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Thumbnail id={id} className="size-20" />
      <div className="min-w-0 flex-1">
        {image && (
          <>
            <p className="truncate font-medium">{image.name}</p>
            <p className={image.alt ? "text-muted line-clamp-2" : "text-beak-ink"}>
              {image.alt || t("images.noAlt")}
            </p>
          </>
        )}
        {image === null && <p className="text-beak-ink">{t("content.missingImage")}</p>}
        {error && <p className="text-danger text-pretty">{describeError(t, error)}</p>}
      </div>
      <div className="flex shrink-0">
        {image && (
          <Link
            to="/images/$image"
            params={{ image: id }}
            target="_blank"
            rel="noreferrer"
            aria-label={t("content.openReference", { entry: name })}
            title={t("content.openReference", { entry: name })}
            className={buttonClass({ variant: "quiet", iconOnly: true })}
          >
            <ExternalLink aria-hidden />
          </Link>
        )}
        {onRemove && (
          <IconButton label={t("content.removeReference", { entry: name })} onClick={onRemove}>
            <X aria-hidden />
          </IconButton>
        )}
      </div>
    </div>
  );
}
