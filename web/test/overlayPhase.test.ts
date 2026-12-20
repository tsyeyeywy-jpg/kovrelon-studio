import { describe, expect, it } from 'vitest';
import { computerOverlayPhase, CU_OVERLAY_COLORS } from '../src/components/computer/overlayPhase';

describe('[mock] computer use overlay phase', () => {
  const base = { running: true, paused: false as const, op: null, pending: false, actions: 0, hasWindow: false };

  it('follows the live session and defaults the border to amber', () => {
    expect(CU_OVERLAY_COLORS.amber.hex).toBe('#f5b942');
    expect(computerOverlayPhase(base)).toMatchObject({ phase: 'connecting', label: 'Connection' });
    expect(computerOverlayPhase({ ...base, op: 'Список приложений' })).toMatchObject({ phase: 'searching' });
    expect(computerOverlayPhase({ ...base, op: 'Запустить «Steam»', hasWindow: true, actions: 1 })).toMatchObject({ phase: 'interacting' });
    expect(computerOverlayPhase({ ...base, pending: true })).toMatchObject({ phase: 'approval', label: 'Awaiting confirmation' });
    expect(computerOverlayPhase({ ...base, paused: 'user' })).toMatchObject({ label: 'You have control' });
    expect(computerOverlayPhase({ ...base, paused: 'pause' })).toMatchObject({ phase: 'paused' });
    expect(computerOverlayPhase({ ...base, op: null, actions: 2, lastVerdict: 'failed' })).toMatchObject({ phase: 'failed' });
    expect(computerOverlayPhase({ ...base, running: false, actions: 2, lastVerdict: 'changed' })).toMatchObject({ phase: 'completed' });
  });
});