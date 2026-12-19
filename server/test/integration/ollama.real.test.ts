// REAL INTEGRATION TESTS against a running Ollama server.
// Run on the machine with Ollama:  npm run test:integration
// Env: OLLAMA_URL (default http://127.0.0.1:11434), NEXUS_TEST_MODEL, NEXUS_TEST_VISION_MODEL.
// If Ollama is unreachable every test is SKIPPED (reported as skipped, never as passed).
import { describe, it, expect, beforeAll } from 'vitest';
import { OllamaClient } from '../../src/ollama/client.js';
import { profileFromShow } from '../../src/ollama/capabilities.js';
import { tinyPng } from '../helpers/fixtures.js';

const url = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
const client = new OllamaClient({ baseUrl: url, timeoutMs: 30_000 });
let reachable = false;
let chatModel: string | undefined = process.env.NEXUS_TEST_MODEL;
let visionModel: string | undefined = process.env.NEXUS_TEST_VISION_MODEL;

// Leave room for reasoning on models that cannot turn it off.
async function shortReply(model: string) {
  const profile = profileFromShow(await client.show(model));
  if (profile.thinkStyle === 'none') return { options: { num_predict: 96 } };
  if (profile.thinkCanDisable) return { think: false, options: { num_predict: 96 } };
  return { options: { num_predict: 1024 } };
}

beforeAll(async () => {
  try {
    const { version } = await client.version();
    if (/mock/i.test(version)) {
      // The Kovrelon test mock answers on this address: these tests must not count it as real Ollama.
      console.warn(`[integration] ${url} is the Kovrelon mock (${version}), not real Ollama: all tests skipped.`);
      return;
    }
    reachable = true;
  } catch {
    console.warn(`[integration] Ollama not reachable at ${url}: all tests skipped.`);
    return;
  }
  const tags = await client.tags();
  for (const t of tags) {
    const p = profileFromShow(await client.show(t.name));
    if (!chatModel && p.capabilities.includes('completion')) chatModel = t.name;
    if (!visionModel && p.capabilities.includes('vision')) visionModel = t.name;
  }
}, 120_000);

describe('[real] Ollama', () => {
  it('reports a version', async (c) => {
    if (!reachable) return c.skip();
    expect((await client.version()).version).toMatch(/\d+\.\d+/);
  });
  it('lists installed models and discovers capabilities', async (c) => {
    if (!reachable) return c.skip();
    const tags = await client.tags();
    console.log(`[integration] ${tags.length} models:`, tags.map((t) => t.name).join(', '));
    for (const t of tags.slice(0, 5)) console.log(`  ${t.name}:`, profileFromShow(await client.show(t.name)).capabilities.join(','));
  });
  it('streams a chat reply via native /api/chat', async (c) => {
    if (!reachable || !chatModel) return c.skip();
    let text = '';
    let done;
    for await (const ch of client.chat({ model: chatModel, ...await shortReply(chatModel), messages: [{ role: 'user', content: 'Reply with the single word: pong' }] })) {
      text += ch.message?.content ?? '';
      if (ch.done) done = ch;
    }
    console.log(`[integration] ${chatModel}: "${text.trim().slice(0, 80)}" eval_count=${done?.eval_count} tok/s=${done?.eval_count && done.eval_duration ? (done.eval_count / (done.eval_duration / 1e9)).toFixed(1) : '?'}`);
    expect(done?.done).toBe(true);
    expect(text.trim().length).toBeGreaterThan(0);
  }, 300_000);
  it('stops a generation when aborted', async (c) => {
    if (!reachable || !chatModel) return c.skip();
    const ac = new AbortController();
    let n = 0;
    await expect(
      (async () => {
        for await (const _ of client.chat({ model: chatModel!, messages: [{ role: 'user', content: 'Count from 1 to 500, one number per line.' }] }, ac.signal)) if (++n === 5) ac.abort();
      })(),
    ).rejects.toMatchObject({ kind: 'aborted' });
  }, 300_000);
  it('shows loaded models with VRAM placement (/api/ps)', async (c) => {
    if (!reachable) return c.skip();
    for (const m of await client.ps()) console.log(`[integration] loaded ${m.name}: ${(m.size / 1e9).toFixed(1)} GB, VRAM ${(((m.size_vram ?? 0) / m.size) * 100).toFixed(0)}%`);
  });
  it('sends an image to a vision model', async (c) => {
    if (!reachable || !visionModel) return c.skip();
    let text = '';
    for await (const ch of client.chat({ model: visionModel, ...await shortReply(visionModel), messages: [{ role: 'user', content: 'What colour is this image? One word.', images: [tinyPng(8, 8).toString('base64')] }] }))
      text += ch.message?.content ?? '';
    console.log(`[integration] ${visionModel} vision reply: "${text.trim()}"`);
    expect(text.length).toBeGreaterThan(0);
  }, 300_000);
});
