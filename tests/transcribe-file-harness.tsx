import React from "react";
import { createRoot } from "react-dom/client";
import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import { mockIPC } from "@tauri-apps/api/mocks";
import translations from "../src/i18n/locales/en/translation.json";
import { TranscribeFileSettings } from "../src/components/settings/transcribe/TranscribeFileSettings";
import { useSettingsStore } from "../src/stores/settingsStore";
import { useFileTranscriptionsStore } from "../src/stores/fileTranscriptionsStore";
import { useFileReadsStore } from "../src/components/settings/history/transcribeFiles";
import type { AppSettings, HistoryEntry } from "../src/bindings";
import "../src/App.css";

// The OS plugin reads these at render time (ShortcutInput needs the OS type).
(window as unknown as Record<string, unknown>).__TAURI_OS_PLUGIN_INTERNALS__ = {
  os_type: "macos",
  platform: "macos",
  family: "unix",
  version: "26.0",
  arch: "aarch64",
  eol: "\n",
  exe_extension: "",
};

// Stands in for the backend's local formatting: numbers as digits.
mockIPC((cmd, args) => {
  if (cmd === "format_transcript_text") {
    const text = (args as { text: string }).text;
    return text
      .replace("thirty five", "35")
      .replace(/^./, (c) => c.toUpperCase());
  }
  return null;
});

const entry = (id: number, overrides: Partial<HistoryEntry>): HistoryEntry =>
  ({
    id,
    file_name: `handy-${id}.wav`,
    timestamp: 0,
    saved: false,
    title: "",
    transcription_text: "",
    post_processed_text: null,
    post_process_prompt: null,
    post_process_requested: false,
    source_name: null,
    language: null,
    ...overrides,
  }) as HistoryEntry;

await i18n
  .use(initReactI18next)
  .init({ lng: "en", resources: { en: { translation: translations } } });
useSettingsStore.setState({
  isLoading: false,
  settings: {
    transcribe_file_shortcut_enabled: false,
    bindings: {
      open_transcribe_file: {
        id: "open_transcribe_file",
        name: "Open Transcribe File",
        description: "",
        default_binding: "option+shift+f",
        current_binding: "option+shift+f",
      },
    },
  } as unknown as AppSettings,
  updateSetting: async (key, value) => {
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, [key]: value } as AppSettings,
    }));
  },
});
useFileReadsStore.setState({ reads: [{ id: 99, name: "lecture.m4a" }] });
useFileTranscriptionsStore.setState({
  items: [
    {
      entry: entry(3, { source_name: "podcast.mp3" }),
      status: { state: "running", percent: 42 },
    },
    {
      entry: entry(2, {
        source_name: "voice memo.mp3",
        transcription_text: "we sold thirty five units today",
      }),
      status: { state: "finished" },
    },
    {
      entry: entry(1, { source_name: "silence.wav" }),
      status: { state: "failed", error: "decode error" },
    },
  ],
});

createRoot(document.getElementById("root")!).render(
  <div className="max-w-3xl mx-auto p-4">
    <TranscribeFileSettings />
  </div>,
);
