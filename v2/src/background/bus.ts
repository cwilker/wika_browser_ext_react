/** In-worker events that push subscription updates to open ports. */
type Events = {
  /** Vault state, accounts, prefs or legacy accounts changed. */
  status: void;
  activity: void;
  claimActivity: void;
  approvals: void;
};

type Listener = () => void;

const listeners = new Map<keyof Events, Set<Listener>>();

export const bus = {
  on(event: keyof Events, listener: Listener): () => void {
    const set = listeners.get(event) ?? new Set();
    set.add(listener);
    listeners.set(event, set);
    return () => set.delete(listener);
  },
  emit(event: keyof Events): void {
    listeners.get(event)?.forEach((l) => l());
  },
};
