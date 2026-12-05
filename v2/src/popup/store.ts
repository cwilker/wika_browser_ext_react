import { create } from 'zustand';
import { writeWorkspace, type PopupWorkspace } from './session';

/**
 * UI-only state: form drafts that survive navigating away and back. Never
 * holds secrets; recovery phrases stay in component state.
 */
type UiState = {
  workspace: PopupWorkspace | null;
  hydrateWorkspace: (workspace: PopupWorkspace | null) => void;
  updateWorkspace: (patch: Partial<Omit<PopupWorkspace, 'scope'>>) => void;
  likeDraft: { count: number; referrerUrl: string };
  setLikeDraft: (draft: { count: number; referrerUrl: string }) => void;
  upgradeDismissed: boolean;
  dismissUpgrade: () => void;
};

export const useUi = create<UiState>((set) => ({
  workspace: null,
  hydrateWorkspace: (workspace) => set({ workspace }),
  updateWorkspace: (patch) => set((state) => {
    if (!state.workspace) return state;
    const workspace = { ...state.workspace, ...patch };
    if(Object.hasOwn(patch,'commentPage')&&patch.commentPage!==state.workspace.commentPage&&!Object.hasOwn(patch,'notificationComment'))workspace.notificationComment=undefined;
    if (Object.hasOwn(patch, 'commentDraft')) {
      const drafts = { ...state.workspace.commentDrafts };
      const prior = state.workspace.commentDraft;
      if (prior) drafts[prior.page] = prior;
      if (patch.commentDraft) drafts[patch.commentDraft.page] = patch.commentDraft;
      else if (prior) delete drafts[prior.page];
      workspace.commentDrafts = drafts;
    }
    writeWorkspace(workspace);
    return { workspace };
  }),
  likeDraft: { count: 1, referrerUrl: '' },
  setLikeDraft: (likeDraft) => set({ likeDraft }),
  upgradeDismissed: false,
  dismissUpgrade: () => set({ upgradeDismissed: true }),
}));
