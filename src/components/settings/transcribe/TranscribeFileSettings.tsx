import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy, Download, FileAudio, Upload, X } from "lucide-react";
import { commands } from "@/bindings";
import { notify } from "@/stores/noticeStore";
import {
  useFileTranscriptionsStore,
  type FileTranscription,
} from "@/stores/fileTranscriptionsStore";
import { useSettings } from "../../../hooks/useSettings";
import { Button } from "../../ui/Button";
import { SettingsGroup } from "../../ui/SettingsGroup";
import { ToggleSwitch } from "../../ui/ToggleSwitch";
import { ShortcutInput } from "../ShortcutInput";
import { copyToClipboard } from "../history/clipboard";
import {
  pickMediaFiles,
  transcribeFiles,
  useFileReadsStore,
} from "../history/transcribeFiles";

const TRANSCRIBE_FILE_BINDING = "open_transcribe_file";

// The text shown for a finished file: post-processed text is already
// formatted; a plain transcript gets the local formatting (numbers, spoken
// punctuation, capitalization) the same way dictation does.
const useDisplayText = (item: FileTranscription): string => {
  const { entry } = item;
  const [formatted, setFormatted] = useState("");
  useEffect(() => {
    if (entry.post_processed_text || !entry.transcription_text) {
      setFormatted("");
      return;
    }
    let current = true;
    commands
      .formatTranscriptText(entry.transcription_text)
      .then((text) => current && setFormatted(text))
      .catch(() => current && setFormatted(entry.transcription_text));
    return () => {
      current = false;
    };
  }, [entry.transcription_text, entry.post_processed_text]);
  return entry.post_processed_text || formatted;
};

const FileResult: React.FC<{ item: FileTranscription }> = ({ item }) => {
  const { t } = useTranslation();
  const remove = useFileTranscriptionsStore((state) => state.remove);
  const text = useDisplayText(item);
  const [copied, setCopied] = useState(false);
  const { entry, status } = item;
  const name = entry.source_name || entry.title;

  let statusText: string | null = null;
  if (status.state === "queued") {
    statusText = t("settings.history.waiting");
  } else if (status.state === "running") {
    statusText =
      status.percent > 0
        ? t("settings.history.transcribingPercent", { percent: status.percent })
        : t("settings.history.transcribing");
  } else if (status.state === "failed") {
    statusText = t("transcribeFile.failed");
  } else if (!entry.transcription_text) {
    statusText = t("transcribeFile.noSpeech");
  }

  const copy = async () => {
    if (await copyToClipboard(text)) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      notify({ title: t("settings.history.copyError") });
    }
  };

  const save = async () => {
    const result = await commands.saveTranscriptAsText(entry.id);
    if (result.status === "error") {
      notify({ title: t("transcribeFile.saveError"), detail: result.error });
    }
  };

  const busy = status.state === "queued" || status.state === "running";

  return (
    <div className="px-4 py-3 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <FileAudio className="w-4 h-4 shrink-0 text-ink-3" />
        <p className="text-sm font-medium truncate flex-1" title={name}>
          {name}
        </p>
        <button
          onClick={copy}
          disabled={!text}
          title={t("settings.history.copyToClipboard")}
          className="p-1.5 rounded-md text-ink-3 hover:text-logo-primary disabled:text-text/20 disabled:cursor-not-allowed cursor-pointer"
        >
          {copied ? (
            <Check className="w-4 h-4" />
          ) : (
            <Copy className="w-4 h-4" />
          )}
        </button>
        <button
          onClick={save}
          disabled={!text}
          title={t("transcribeFile.saveText")}
          className="p-1.5 rounded-md text-ink-3 hover:text-logo-primary disabled:text-text/20 disabled:cursor-not-allowed cursor-pointer"
        >
          <Download className="w-4 h-4" />
        </button>
        <button
          onClick={() => remove(entry.id)}
          title={t("transcribeFile.removeFromList")}
          className="p-1.5 rounded-md text-ink-3 hover:text-logo-primary cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {statusText ? (
        <p
          className={`text-sm ${busy ? "text-ink-2 animate-pulse" : "text-ink-3"}`}
        >
          {statusText}
        </p>
      ) : (
        <p className="text-sm whitespace-pre-wrap break-words select-text cursor-text max-h-72 overflow-y-auto">
          {text}
        </p>
      )}
    </div>
  );
};

export const TranscribeFileSettings: React.FC = () => {
  const { t } = useTranslation();
  const items = useFileTranscriptionsStore((state) => state.items);
  const clear = useFileTranscriptionsStore((state) => state.clear);
  const pickRequested = useFileTranscriptionsStore(
    (state) => state.pickRequested,
  );
  const reads = useFileReadsStore((state) => state.reads);
  const { getSetting, updateSetting, isUpdating } = useSettings();
  const shortcutEnabled =
    getSetting("transcribe_file_shortcut_enabled") ?? false;
  const picking = useRef(false);

  const pick = useCallback(async () => {
    if (picking.current) return;
    picking.current = true;
    try {
      const paths = await pickMediaFiles();
      if (paths) await transcribeFiles(paths);
    } catch (error) {
      console.error("Failed to pick a file to transcribe:", error);
      notify({ title: t("settings.history.transcribeFailed") });
    } finally {
      picking.current = false;
    }
  }, [t]);

  // The shortcut asks for the picker; open it once per request, including a
  // request made just before this tab mounted.
  const handledPick = useRef(0);
  useEffect(() => {
    if (pickRequested > handledPick.current) {
      handledPick.current = pickRequested;
      pick();
    }
  }, [pickRequested, pick]);

  return (
    <div className="max-w-3xl w-full mx-auto space-y-6">
      <div className="space-y-2">
        <div className="px-4">
          <h2 className="text-xs font-medium text-ink-3 uppercase tracking-wide">
            {t("transcribeFile.title")}
          </h2>
          <p className="text-xs text-ink-3 mt-1">
            {t("transcribeFile.description")}
          </p>
        </div>
        <button
          onClick={pick}
          className="w-full flex flex-col items-center justify-center gap-2 px-4 py-8 rounded-lg border-2 border-dashed border-line hover:border-logo-primary hover:bg-logo-primary/5 transition-colors cursor-pointer"
        >
          <Upload className="w-7 h-7 text-logo-primary" />
          <span className="text-sm font-semibold">
            {t("transcribeFile.choose")}
          </span>
          <span className="text-xs text-ink-2">
            {t("transcribeFile.orDrop")}
          </span>
          <span className="text-xs text-ink-3">
            {t("transcribeFile.formats")}
          </span>
        </button>
      </div>

      {(reads.length > 0 || items.length > 0) && (
        <div className="space-y-2">
          <div className="px-4 flex items-center justify-between">
            <h2 className="text-xs font-medium text-ink-3 uppercase tracking-wide">
              {t("transcribeFile.results")}
            </h2>
            {items.length > 0 && (
              <Button variant="ghost" size="sm" onClick={clear}>
                {t("transcribeFile.clear")}
              </Button>
            )}
          </div>
          <div className="bg-background border border-line rounded-lg divide-y divide-line">
            {reads.map((read) => (
              <div
                key={`read-${read.id}`}
                className="px-4 py-3 flex items-center gap-2 text-sm text-ink-2 animate-pulse"
              >
                <FileAudio className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {t("transcribeFile.reading", { name: read.name })}
                </span>
              </div>
            ))}
            {items.map((item) => (
              <FileResult key={item.entry.id} item={item} />
            ))}
          </div>
          <p className="px-4 text-xs text-ink-3">
            {t("transcribeFile.alsoInHistory")}
          </p>
        </div>
      )}

      <SettingsGroup title={t("transcribeFile.shortcutGroup")}>
        <ToggleSwitch
          checked={shortcutEnabled}
          onChange={(enabled) =>
            updateSetting("transcribe_file_shortcut_enabled", enabled)
          }
          isUpdating={isUpdating("transcribe_file_shortcut_enabled")}
          label={t("transcribeFile.shortcutToggle")}
          description={t("transcribeFile.shortcutToggleDescription")}
          descriptionMode="tooltip"
          grouped={true}
        />
        {shortcutEnabled && (
          <ShortcutInput shortcutId={TRANSCRIBE_FILE_BINDING} grouped={true} />
        )}
      </SettingsGroup>
    </div>
  );
};
