import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { OllamaClient } from '../ollama/client.js';
import { OllamaError } from '../ollama/errors.js';

export interface Check {
  id: string;
  status: 'ok' | 'warn' | 'error' | 'info';
  title: string;
  detail?: string;
  hint?: string;
}

function which(cmd: string): Promise<string | null> {
  const finder = process.platform === 'win32' ? 'where' : 'which';
  return new Promise((resolve) => {
    execFile(finder, [cmd], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout.split(/\r?\n/).find(Boolean)?.trim() ?? null);
    });
  });
}

function findOllamaBinary(): Promise<string | null> {
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const la = process.env.LOCALAPPDATA;
    if (la) candidates.push(path.join(la, 'Programs', 'Ollama', 'ollama.exe'));
    candidates.push('D:\\Ollama\\ollama.exe', 'D:\\Program Files\\Ollama\\ollama.exe', 'C:\\Program Files\\Ollama\\ollama.exe');
  } else {
    candidates.push('/usr/local/bin/ollama', '/usr/bin/ollama');
  }
  for (const c of candidates) if (fs.existsSync(c)) return Promise.resolve(c);
  return which('ollama');
}

export async function runDiagnostics(client: OllamaClient, dataDir: string): Promise<{ checks: Check[]; endpoints: Record<string, string>; ollamaVersion: string | null }> {
  const checks: Check[] = [];
  const endpoints: Record<string, string> = {};
  let ollamaVersion: string | null = null;

  const [major, minor] = process.versions.node.split('.').map(Number) as [number, number];
  checks.push({
    id: 'node',
    status: major > 22 || (major === 22 && minor >= 13) ? 'ok' : 'error',
    title: `Node.js ${process.versions.node}`,
    hint: major < 22 ? 'Нужен Node.js 22.13+ (LTS).' : undefined,
  });

  try {
    const v = await client.version();
    ollamaVersion = v.version;
    checks.push({ id: 'ollama', status: 'ok', title: `Ollama ${v.version} отвечает`, detail: client.baseUrl });
  } catch (e) {
    const oe = e as OllamaError;
    const bin = await findOllamaBinary();
    checks.push({
      id: 'ollama',
      status: 'error',
      title: oe.kind === 'dns' ? 'Неверный адрес Ollama' : 'Сервер Ollama недоступен',
      detail: `${client.baseUrl}: ${oe.message}`,
      hint: bin ? `Ollama установлена (${bin}), но сервер не запущен. Запустите приложение Ollama или выполните «ollama serve».` : 'Ollama не найдена. Установите с https://ollama.com/download и запустите.',
    });
  }

  if (ollamaVersion) {
    for (const ep of ['/api/tags', '/api/ps']) {
      try {
        await (ep === '/api/tags' ? client.tags() : client.ps());
        endpoints[ep] = 'available';
      } catch (e) {
        endpoints[ep] = (e as OllamaError).kind === 'endpoint_missing' ? 'missing' : 'unknown';
      }
    }
    for (const ep of ['/api/show', '/api/chat', '/api/generate', '/api/embed']) endpoints[ep] = await client.probeEndpoint(ep);
    endpoints['/api/delete'] = await client.probeEndpoint('/api/delete', 'DELETE');
    endpoints['/api/pull'] = 'not probed (would start a download)';
    const missing = Object.entries(endpoints).filter(([, s]) => s === 'missing').map(([e]) => e);
    checks.push({
      id: 'endpoints',
      status: missing.length ? 'warn' : 'ok',
      title: missing.length ? `Нет эндпоинтов: ${missing.join(', ')}` : 'Нативные эндпоинты Ollama доступны',
      hint: missing.length ? 'Обновите Ollama до последней версии.' : undefined,
    });
    try {
      const tags = await client.tags();
      checks.push({ id: 'models', status: tags.length ? 'ok' : 'warn', title: `Установлено моделей: ${tags.length}`, hint: tags.length ? undefined : 'Скачайте модель в разделе «Модели», например gemma3:12b или qwen3:8b.' });
    } catch {
      /* reported above */
    }
  }

  const modelsDir = process.env.OLLAMA_MODELS;
  checks.push({
    id: 'ollama_models',
    status: 'info',
    title: modelsDir ? `OLLAMA_MODELS = ${modelsDir}` : 'OLLAMA_MODELS не задана (Ollama использует путь по умолчанию)',
    detail: 'Kovrelon не меняет настройки Ollama.',
  });

  for (const tool of ['ffmpeg', 'ffprobe', 'git', 'nvidia-smi']) {
    const p = await which(tool);
    checks.push({
      id: tool,
      status: p ? 'ok' : 'warn',
      title: p ? `${tool}: найден` : `${tool}: не найден`,
      detail: p ?? undefined,
      hint: p ? undefined : tool.startsWith('ff') ? 'Нужен для видео и аудио. winget install Gyan.FFmpeg' : tool === 'git' ? 'Нужен для раздела Git. winget install Git.Git' : 'Нужен для мониторинга GPU (ставится вместе с драйвером NVIDIA). Путь можно указать в Настройках.',
    });
  }

  try {
    fs.accessSync(dataDir, fs.constants.W_OK);
    const st = fs.statfsSync(dataDir);
    const freeGb = (st.bavail * st.bsize) / 1024 ** 3;
    checks.push({ id: 'data', status: freeGb < 2 ? 'warn' : 'ok', title: `Папка данных доступна для записи (свободно ${freeGb.toFixed(1)} ГБ)`, detail: dataDir });
  } catch (e) {
    checks.push({ id: 'data', status: 'error', title: 'Папка данных недоступна', detail: `${dataDir}: ${(e as Error).message}` });
  }
  checks.push({ id: 'memory', status: 'info', title: `RAM: ${(os.freemem() / 1024 ** 3).toFixed(1)} / ${(os.totalmem() / 1024 ** 3).toFixed(1)} ГБ свободно` });
  return { checks, endpoints, ollamaVersion };
}
