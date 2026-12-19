import { vi } from 'vitest';
import { buildApp } from '../../src/app.js';

export async function buildMockApp(...args: Parameters<typeof buildApp>) {
  const built = await buildApp(...args);
  // The fake models don't occupy this machine's RAM or GPU.
  vi.spyOn(built.ctx.contextEngine, 'snapshot').mockResolvedValue({
    loaded: null,
    hw: { ramFree: 16 * 1024 ** 3, ramTotal: 32 * 1024 ** 3, vramFree: 10 * 1024 ** 3, vramTotal: 12 * 1024 ** 3, vramReclaimable: 0 },
  });
  return built;
}
