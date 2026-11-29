import { create } from "zustand";
import { events, type HistoryEntry } from "@/bindings";

export type FileTranscriptionState =
  | { state: "queued" }
  | { state: "running"; percent: number }
  | { state: "finished" }
  | { state: "failed"; error: string };

export interface FileTranscription {
  entry: HistoryEntry;
  status: FileTranscriptionState;
}

// Files added this session, newest first, for the Transcribe File tab. Each
// file also lands in History; this list only follows the ones added here or
// dropped on the window, so the tab can show their text as it arrives.
interface FileTranscriptionsStore {
  items: FileTranscription[];
  // Set by the "open Transcribe File" shortcut; the tab opens its picker.
  pickRequested: number;
  initialized: boolean;
  initialize: () => Promise<void>;
  add: (entry: HistoryEntry) => void;
  remove: (id: number) => void;
  clear: () => void;
  requestPick: () => void;
}

// A short file's job can start, or even finish, before `transcribeFile`
// resolves and the tab learns the entry's id, so the latest event for each
// recent entry is kept until it's added. Bounded: dictations land here too.
const early = new Map<number, Partial<FileTranscription>>();
const MAX_EARLY = 50;

const remember = (id: number, change: Partial<FileTranscription>) => {
  early.set(id, { ...early.get(id), ...change });
  if (early.size > MAX_EARLY) {
    const oldest = early.keys().next().value;
    if (oldest !== undefined) early.delete(oldest);
  }
};

const isTracked = (items: FileTranscription[], id: number) =>
  items.some((item) => item.entry.id === id);

const update = (
  items: FileTranscription[],
  id: number,
  change: (item: FileTranscription) => FileTranscription,
) => items.map((item) => (item.entry.id === id ? change(item) : item));

export const useFileTranscriptionsStore = create<FileTranscriptionsStore>()(
  (set, get) => ({
    items: [],
    pickRequested: 0,
    initialized: false,

    initialize: async () => {
      if (get().initialized) return;
      set({ initialized: true });

      await events.transcriptionJob.listen(({ payload }) => {
        const { entry_id: id, status } = payload;
        if (!isTracked(get().items, id)) {
          remember(id, { status });
          return;
        }
        set((state) => ({
          items: update(state.items, id, (item) => ({ ...item, status })),
        }));
      });
      await events.historyUpdatePayload.listen(({ payload }) => {
        if (payload.action === "updated") {
          const entry = payload.entry;
          if (!isTracked(get().items, entry.id)) {
            remember(entry.id, { entry });
            return;
          }
          set((state) => ({
            items: update(state.items, entry.id, (item) => ({
              ...item,
              entry,
            })),
          }));
        } else if (payload.action === "deleted") {
          get().remove(payload.id);
        }
      });
    },

    add: (entry) => {
      const seen = early.get(entry.id);
      early.delete(entry.id);
      set((state) => ({
        items: [
          {
            entry: seen?.entry ?? entry,
            // A file is queued as soon as it's added; the job's events follow.
            status: seen?.status ?? { state: "queued" },
          },
          ...state.items.filter((item) => item.entry.id !== entry.id),
        ],
      }));
    },

    remove: (id) =>
      set((state) => ({
        items: state.items.filter((item) => item.entry.id !== id),
      })),

    clear: () => set({ items: [] }),

    requestPick: () =>
      set((state) => ({ pickRequested: state.pickRequested + 1 })),
  }),
);
