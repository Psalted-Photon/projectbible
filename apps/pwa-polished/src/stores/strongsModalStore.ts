import { writable } from 'svelte/store';
import { lookupStore } from './lookupStore';
import type { StrongsStop } from '../lib/openWork';

export interface StrongsModalState {
  isOpen: boolean;
  /** The entry to show — exact, split letter and all (G2424G is Jesus, G2424K
   *  Joshua). Null opens the contents. */
  strongsId: string | null;
  /** With no entry, the contents open searched for this. */
  search: string | null;
  /** Coming back to the entry by a crumb: how it was left. */
  restore: StrongsStop | null;
}

const closed: StrongsModalState = { isOpen: false, strongsId: null, search: null, restore: null };

function createStrongsModalStore() {
  const { subscribe, set } = writable<StrongsModalState>({ ...closed });

  return {
    subscribe,
    // One card holds all five works; lookupStore says which is on top.
    open: (data: { strongsId: string | null; search?: string | null; restore?: StrongsStop | null }) => {
      set({ isOpen: true, strongsId: data.strongsId, search: data.search ?? null, restore: data.restore ?? null });
      lookupStore.show('strongs');
    },
    close: () => {
      set({ ...closed });
      lookupStore.close();
    },
  };
}

export const strongsModalStore = createStrongsModalStore();
