import { create } from 'zustand';

/**
 * UI-only state: form drafts that survive navigating away and back. Never
 * holds secrets; recovery phrases stay in component state.
 */
type UiState = {
  sendDraft: { to: string; amount: string };
  setSendDraft: (draft: { to: string; amount: string }) => void;
  likeDraft: { count: number; referrerUrl: string };
  setLikeDraft: (draft: { count: number; referrerUrl: string }) => void;
  upgradeDismissed: boolean;
  dismissUpgrade: () => void;
};

export const useUi = create<UiState>((set) => ({
  sendDraft: { to: '', amount: '' },
  setSendDraft: (sendDraft) => set({ sendDraft }),
  likeDraft: { count: 1, referrerUrl: '' },
  setLikeDraft: (likeDraft) => set({ likeDraft }),
  upgradeDismissed: false,
  dismissUpgrade: () => set({ upgradeDismissed: true }),
}));
