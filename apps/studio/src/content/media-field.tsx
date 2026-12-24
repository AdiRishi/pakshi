import { acceptedTypes, acceptsType, imageTypes } from "@repo/fields/site";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ExternalLink, X } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { can, describeError } from "../api.ts";
import { useClock } from "../clock.ts";
import { Button, buttonClass, IconButton } from "../components/button.tsx";
import { formatBytes } from "../format.ts";
import { imageQuery, isImage } from "../images/data.ts";
import { FileIcon, Thumbnail } from "../images/photo.tsx";
import { ImagePicker } from "../images/picker.tsx";
import { useSession } from "../session.ts";
import type { InputOf } from "./inputs.ts";
import { useScope, type Amend } from "./scope.ts";

interface MediaFieldProps {
  label: string;
  input: InputOf<"media">;
  onChange: (amend: Amend) => void;
}

export function MediaField({ label, input, onChange }: MediaFieldProps) {
  const { t } = useTranslation();
  const scope = useScope();
  const locked = input.field.private === true && !can(useSession(), "media.private");
  const readOnly = scope.readOnly || locked;
  const [picking, setPicking] = useState(false);
  const choose = useRef<HTMLDivElement>(null);
  const id = input.value;
  const set = (value: string) => onChange(() => ({ ...input, value }));
  const accept = acceptedTypes(input.field);
  const takesImages = accept.every((type) => acceptsType(imageTypes, type));
  const choice = t(takesImages ? "content.chooseImage" : "content.chooseFile");
  const action = id ? t("content.changeImage") : choice;

  return (
    <div className="grid grid-cols-1 gap-2">
      {!id && readOnly && (
        <p className="text-muted">{t(takesImages ? "content.noImage" : "content.noFile")}</p>
      )}
      {locked && <p className="text-muted">{t("content.privateFile")}</p>}
      {id && !locked && (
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
          title={choice}
          accept={accept}
          private={input.field.private === true}
          field={label}
          chosen={[id]}
          onPick={set}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

function Chosen({ id, onRemove }: { id: string; onRemove: (() => void) | undefined }) {
  const { t } = useTranslation();
  const { locale } = useClock();
  const { data: image, error } = useQuery(imageQuery(id));
  const name = image?.name ?? t("content.image");
  return (
    <div className="flex min-w-0 items-center gap-3">
      {image && !isImage(image) ? (
        <span className="bg-mist text-muted grid size-20 shrink-0 place-items-center rounded-md">
          <FileIcon type={image.type} className="size-7" />
        </span>
      ) : (
        <Thumbnail id={id} className="size-20" />
      )}
      <div className="min-w-0 flex-1">
        {image && (
          <>
            <p className="truncate font-medium">{image.name}</p>
            {isImage(image) ? (
              <p className={image.alt ? "text-muted line-clamp-2" : "text-beak-ink"}>
                {image.alt || t("images.noAlt")}
              </p>
            ) : (
              <p className="text-muted">{formatBytes(image.bytes, locale)}</p>
            )}
          </>
        )}
        {image === null && <p className="text-beak-ink">{t("content.missingImage")}</p>}
        {error && <p className="text-danger text-pretty">{describeError(t, error)}</p>}
      </div>
      <div className="flex shrink-0">
        {image && (
          <Link
            to="/files/$file"
            params={{ file: id }}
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
