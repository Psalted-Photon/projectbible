import { writable } from 'svelte/store';

export type PaneType = 'settings' | 'packs' | 'notes' | 'commentaries' | 'wakealarm';

export interface PaneState {
  id: string;
  type: PaneType;
  position: 'left' | 'right' | 'bottom';
  width?: number; // percentage for left/right
  height?: number; // percentage for bottom
  zIndex: number;
  isOpen: boolean;
  /** Opened over everything, from a card that can sit on top of any view. */
  onTop?: boolean;
}

/** A spot in Settings to open at. SettingsPane goes there and clears it. */
export const settingsSpot = writable<'voice' | null>(null);

function createPaneStore() {
  const { subscribe, update } = writable<PaneState[]>([]);

  return {
    subscribe,
    
    openPane: (type: PaneType, position: 'left' | 'right' | 'bottom', raise = false) => {
      update(panes => {
        // One opened from a raised pane (Manage Packs, from Settings) goes up with it.
        const onTop = raise || panes.some(p => p.isOpen && p.onTop);
        const existingPane = panes.find(p => p.type === type);
        if (existingPane) {
          return panes.map(p =>
            p.id === existingPane.id ? { ...p, isOpen: true, onTop } : p
          );
        }
        
        const isMobilePhone = typeof window !== 'undefined' && window.innerWidth <= 480;
        const newPane: PaneState = {
          id: `${type}-${Date.now()}`,
          type,
          position,
          width: position === 'left' || position === 'right' ? (isMobilePhone ? 75 : 40) : undefined,
          height: position === 'bottom' ? 50 : undefined,
          zIndex: Math.max(0, ...panes.map(p => p.zIndex)) + 1,
          isOpen: true,
          onTop
        };
        
        return [...panes, newPane];
      });
    },
    
    closePane: (id: string) => {
      update(panes => 
        panes.map(p => p.id === id ? { ...p, isOpen: false } : p)
      );
    },
    
    resizePane: (id: string, size: number) => {
      update(panes => 
        panes.map(p => {
          if (p.id !== id) return p;
          if (p.position === 'left' || p.position === 'right') {
            return { ...p, width: Math.max(20, Math.min(80, size)) };
          }
          return { ...p, height: Math.max(20, Math.min(80, size)) };
        })
      );
    },
    
    closeAllPanes: () => {
      update(panes => panes.map(p => ({ ...p, isOpen: false })));
    }
  };
}

export const paneStore = createPaneStore();

/** Settings, in front of whatever is open, at the Read Aloud voice. */
export function openVoiceSettings(): void {
  settingsSpot.set('voice');
  paneStore.openPane('settings', 'right', true);
}

// Signals which edge's pane or window is in "pending close" state during a
// drag-to-dismiss gesture. Panes never use top; docked windows can.
export const pendingCloseEdge = writable<'left' | 'right' | 'bottom' | 'top' | null>(null);

