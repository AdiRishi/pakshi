import type { Json } from "@repo/definition/wire";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AudioLines, Upload } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask } from "../api.ts";
import { Button } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { Alert, Notice } from "../components/states.tsx";
import { useExplain } from "../errors.ts";
import type { Change } from "./change.ts";
import { type EditPropsBeside, useFrame } from "./edit.tsx";
import { useEditing } from "./editing.ts";
import { Drop } from "./files.tsx";
import { Group } from "./group.tsx";
import { useUpload } from "./use-upload.ts";
import { isBlank, type Line, readFile, readTranscript, textOfLines } from "./values.ts";

/** Such as "4:05", or "1:04:05" after an hour. */
function clockOf(seconds: number) {
  const parts = [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    Math.floor(seconds) % 60,
  ];
  const [first, ...rest] = parts[0] ? parts : parts.slice(1);
  return [first, ...rest.map((part) => String(part).padStart(2, "0"))].join(":");
}

const valueOf = (lines: readonly Line[]) =>
  lines.some(({ text }) => text.trim()) ? { $lines: lines.map((line) => ({ ...line })) } : null;

/** Each line with its time. Without words, it goes away when the entry is saved. */
function Lines({
  lines,
  onChange,
}: {
  lines: readonly Line[];
  onChange: (change: Change) => void;
}) {
  const { t } = useTranslation();
  const write = (index: number, text: string) =>
    onChange((now) =>
      valueOf(
        (readTranscript(now) ?? []).map((line, at) => (at === index ? { ...line, text } : line)),
      ),
    );
  return (
    <ol className="bg-wash mt-2 grid max-h-96 gap-1 overflow-y-auto rounded-xl p-2">
      {lines.map(({ at, text }, index) => (
        <li
          key={index}
          className="flex items-baseline gap-2 [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]"
        >
          <span className="text-muted-foreground w-14 shrink-0 text-right text-sm tabular-nums">
            {clockOf(at)}
          </span>
          <textarea
            aria-label={t("files.lineAt", { time: clockOf(at) })}
            value={text}
            rows={1}
            dir="auto"
            onChange={({ target }) => write(index, target.value)}
            className="focus:bg-raised focus:ring-accent field-sizing-content min-w-0 flex-1 resize-none rounded-lg px-2 py-1 text-base focus:ring-2 focus:outline-none focus:ring-inset"
          />
        </li>
      ))}
    </ol>
  );
}

interface FromRecordingProps {
  /** The ID of the file that somebody speaks in. */
  recording: string;
  /** What the field has now. */
  value: Json | undefined;
  onUse: (lines: readonly Line[]) => void;
}

/** Lets Pakshi write the transcript, and puts it into the entry only when somebody says so. */
function FromRecording({ recording, value, onUse }: FromRecordingProps) {
  const { t, i18n } = useTranslation();
  const explain = useExplain();
  const client = useQueryClient();
  const [isAsking, setIsAsking] = useState(false);
  const look = ask("transcripts.look", { recording });
  const { data: heard } = useQuery({
    ...look,
    refetchInterval: ({ state }) => (state.data?.state === "writing" ? 5_000 : false),
  });
  const start = useMutation({
    mutationFn: () => api.call("transcripts.write", { recording }),
    onSuccess: (answer) => client.setQueryData(look.queryKey, answer),
  });
  if (!heard) return null;
  const { state, share, why } = heard;
  const button = (label: string) => (
    <>
      <Button
        icon={<AudioLines aria-hidden />}
        pending={start.isPending}
        onClick={() => start.mutate()}
      >
        {label}
      </Button>
      {start.error && <Alert>{explain(start.error)}</Alert>}
    </>
  );

  if (state === "none")
    return why === null ? (
      <div className="grid justify-items-start gap-2">
        {button(t("files.listen"))}
        <p className="text-muted-foreground text-sm text-pretty">{t("files.listenHelp")}</p>
      </div>
    ) : (
      <p className="text-muted-foreground text-sm text-pretty">{why}</p>
    );
  if (state === "failed") return <Notice action={button(t("common.retry"))}>{why}</Notice>;
  if (state === "writing")
    return (
      <Notice {...(why !== null && { action: button(t("common.retry")) })}>
        <p>{why === null ? t("files.listening") : `${why} ${t("files.listenRetries")}`}</p>
        <div className="mt-2 flex items-center gap-3">
          <progress
            value={share}
            max={1}
            aria-label={t("files.listening")}
            className="[&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-accent [&::-moz-progress-bar]:bg-accent h-1.5 min-w-0 flex-1 appearance-none overflow-hidden rounded-full"
          />
          <span className="w-11 text-right">
            {share.toLocaleString(i18n.language, { style: "percent" })}
          </span>
        </div>
      </Notice>
    );
  if (!heard.lines.length) return <Notice>{t("files.heardNothing")}</Notice>;
  if (isBlank(value))
    return (
      <Notice
        tone="attention"
        action={
          <Button variant="primary" onClick={() => onUse(heard.lines)}>
            {t("files.useHeard")}
          </Button>
        }
      >
        {t("files.heard")}
      </Notice>
    );
  // The Runtime hasn't read a subtitle file that somebody has just uploaded.
  if (textOfLines(readTranscript(value) ?? []) === textOfLines(heard.lines)) return null;
  return (
    <div>
      <Button icon={<AudioLines aria-hidden />} onClick={() => setIsAsking(true)}>
        {t("files.replaceWithHeard")}
      </Button>
      {isAsking && (
        <FormDialog
          title={t("files.replaceTitle")}
          description={t("files.replaceHelp")}
          action={t("files.replaceWithHeard")}
          danger
          pending={false}
          onClose={() => setIsAsking(false)}
          onSubmit={() => {
            onUse(heard.lines);
            setIsAsking(false);
          }}
        />
      )}
    </div>
  );
}

/** Subtitles from a file, which the Runtime reads when it is saved, or written from the recording. */
export function TranscriptField({ beside, ...props }: EditPropsBeside<"transcript">) {
  const { t } = useTranslation();
  const { readOnly } = useEditing();
  const [isOpen, setIsOpen] = useState(false);
  const { value, onChange } = props;
  const { from } = props.field;
  const frame = useFrame(props);
  const lines = readTranscript(value);
  const recording = from === undefined ? undefined : readFile(beside[from]);
  const upload = useUpload(
    { image: false, types: null, maxMb: 5 },
    ({ id, url, name, type, bytes }) => onChange({ $stored: { id, url, name, type, bytes } }),
  );
  const shown = lines ? textOfLines(lines) : readFile(value)?.name;
  const words = shown !== undefined && (
    <p className="bg-wash line-clamp-4 rounded-xl px-4 py-3">{shown}</p>
  );
  if (readOnly) return <Group {...frame}>{words}</Group>;
  return (
    <Group {...frame}>
      <div className="grid gap-3">
        <Drop
          accept=".vtt,.srt"
          action={t(words ? "files.otherFile" : "files.chooseSubtitles")}
          hint={t("files.subtitlesHelp")}
          icon={<Upload aria-hidden />}
          upload={upload}
        >
          {words && (
            <>
              {/* Before the lines, so that nobody has to go through all of them to close them. */}
              {lines && (
                <Button aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
                  {t(isOpen ? "files.closeLines" : "files.readLines")}
                </Button>
              )}
              <div className="mt-2">
                {lines && isOpen ? (
                  <>
                    <p className="text-muted-foreground text-sm text-pretty">
                      {t("files.linesHelp")}
                    </p>
                    <Lines lines={lines} onChange={onChange} />
                  </>
                ) : (
                  words
                )}
              </div>
            </>
          )}
        </Drop>
        {recording && (
          <FromRecording
            key={recording.id}
            recording={recording.id}
            value={value}
            onUse={(heard) => {
              onChange(valueOf(heard));
              setIsOpen(true);
            }}
          />
        )}
      </div>
    </Group>
  );
}
