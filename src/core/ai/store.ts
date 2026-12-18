import { create } from "zustand";
import { isDesktop, errorMessage } from "@/core/data/backend";
import { aiApi, type AiState, type ContextRef, type Target } from "./api";

/**
 * Shared AI gateway state (providers, routes, settings) as Rust reports it. Nothing here is
 * persisted by the window: the database and the keychain are the only stores.
 */
interface AiStore {
  state: AiState | null;
  error: string | null;
  loading: boolean;
  load: () => Promise<AiState | null>;
  /** A drafting request handed to the assistant panel by another page (e.g. "Draft with AI"). */
  pending: PendingAsk | null;
  ask: (p: PendingAsk) => void;
  takePending: () => PendingAsk | null;
  /** Bumped when a proposal is created or decided, so lesson pages refetch. */
  proposalsVersion: number;
  bumpProposals: () => void;
}

export interface PendingAsk {
  task: string;
  prompt: string;
  context: ContextRef[];
  target?: Target;
  /** Send at once (still via the payload preview when that is due). */
  autoSend?: boolean;
}

export const useAi = create<AiStore>((set, get) => ({
  state: null,
  error: null,
  loading: false,
  load: async () => {
    if (!isDesktop) return null;
    set({ loading: true });
    try {
      const state = await aiApi.state();
      set({ state, error: null, loading: false });
      return state;
    } catch (e) {
      set({ error: errorMessage(e), loading: false });
      return null;
    }
  },
  pending: null,
  ask: (p) => set({ pending: p }),
  takePending: () => {
    const p = get().pending;
    if (p) set({ pending: null });
    return p;
  },
  proposalsVersion: 0,
  bumpProposals: () => set((s) => ({ proposalsVersion: s.proposalsVersion + 1 })),
}));

/** True when at least one provider is enabled (and, for cloud ones, has a key). */
export function aiReady(state: AiState | null): boolean {
  return !!state?.profiles.some((p) => p.enabled && (p.hasKey || p.kind === "ollama" || p.kind === "openai_compatible" || p.kind === "mock"));
}
