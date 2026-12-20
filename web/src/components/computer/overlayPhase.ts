/** Labels for the desktop Computer Use overlay. Derived only from the live chat status. */

export type CuOverlayPhase = 'connecting' | 'observing' | 'searching' | 'interacting' | 'approval' | 'paused' | 'completed' | 'failed';

export const CU_OVERLAY_COLORS = {
  amber: { hex: '#f5b942', label: 'Amber' },
  blue: { hex: '#3b82f6', label: 'Blue' },
  cyan: { hex: '#22d3ee', label: 'Turquoise' },
  violet: { hex: '#8b5cf6', label: 'Purple' },
  green: { hex: '#34d399', label: 'Green' },
} as const;

export type CuOverlayColor = keyof typeof CU_OVERLAY_COLORS;
export type CuOverlayMotion = 'off' | 'soft' | 'strong';

export const CU_OVERLAY_MOTIONS: Record<CuOverlayMotion, string> = {
  off: 'No animation',
  soft: 'Soft',
  strong: 'Noticeable',
};

const LABELS: Record<CuOverlayPhase, string> = {
  connecting: 'Connection',
  observing: 'Observation',
  searching: 'Search',
  interacting: 'Action',
  approval: 'Awaiting confirmation',
  paused: 'Pause',
  completed: 'Done',
  failed: 'Error',
};

export function computerOverlayPhase(s: {
  running: boolean;
  paused: false | 'pause' | 'user' | boolean;
  op: string | null;
  pending: boolean;
  actions: number;
  lastVerdict?: string | null;
  hasWindow: boolean;
}): { phase: CuOverlayPhase; label: string } {
  if (s.paused === 'user') return { phase: 'paused', label: 'You have control' };
  if (s.paused) return { phase: 'paused', label: LABELS.paused };
  if (s.pending) return { phase: 'approval', label: LABELS.approval };
  const op = (s.op ?? '').toLowerCase();
  if (/подтвержд/.test(op)) return { phase: 'approval', label: LABELS.approval };
  if (/apps|ищу|поиск|список приложений/.test(op)) return { phase: 'searching', label: LABELS.searching };
  if (/запус|показать|click|type|key|scroll|drag|клик|ввод|нажа|прокрут|перетаск/.test(op)) return { phase: 'interacting', label: LABELS.interacting };
  if (/снимок|статус|наблюд|монитор|screenshot|status/.test(op)) return { phase: 'observing', label: LABELS.observing };
  if (!s.running) {
    if (s.lastVerdict === 'failed' || s.lastVerdict === 'blocked') return { phase: 'failed', label: LABELS.failed };
    return { phase: 'completed', label: LABELS.completed };
  }
  if (!s.op && (s.lastVerdict === 'failed' || s.lastVerdict === 'blocked')) return { phase: 'failed', label: LABELS.failed };
  if (!s.op && s.actions === 0 && !s.hasWindow) return { phase: 'connecting', label: LABELS.connecting };
  return { phase: 'observing', label: LABELS.observing };
}
