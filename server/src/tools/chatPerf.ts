import { OllamaClient } from '../ollama/client.js';
import { selectToolGroups } from '../context/toolSelect.js';

async function chat() {
  const client = new OllamaClient({ baseUrl: 'http://127.0.0.1:11434' });
  const text = 'Сколько будет 2 + 2? Ответь одной цифрой.';
  const model = 'qwen3-vl:8b';
  const sel = selectToolGroups({ text, chatMode: 'chat', scopeKind: 'chat', modeGroups: ['read', 'write', 'document', 'command', 'git'], previousUsedTools: false, enabled: true });
  if (sel.groups.length) throw new Error('Лишние инструменты');
  const samples = [];
  for (let i = 0; i < 4; i++) {
    const start = Date.now();
    let ttft, thinking = 0, answer = '';
    for await (const chunk of client.chat({ model, messages: [{ role: 'user', content: text }], think: false, options: { num_ctx: 4096, temperature: 0, num_predict: 64 } })) {
      thinking += chunk.message?.thinking?.length ?? 0;
      answer += chunk.message?.content ?? '';
      if (answer || thinking) ttft ??= Date.now() - start;
      if (chunk.done) samples.push({ ttft, thinking, correct: answer.trim() === '4', loadMs: Math.round((chunk.load_duration ?? 0) / 1e6), tokensPerSec: chunk.eval_duration ? Math.round((chunk.eval_count ?? 0) * 1e10 / chunk.eval_duration) / 10 : null });
    }
  }
  return { model, tools: sel.groups.length, samples };
}
console.log(JSON.stringify(await chat(), null, 2));
