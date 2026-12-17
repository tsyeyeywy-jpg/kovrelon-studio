import { useApp } from '../../store';
import { compact, promptTokPerSec, sec, tokPerSec } from '../../lib/format';
import { useGpuLive } from '../DiagnosticsDrawer';
import { Popover } from './Popover';
import { useState } from 'react';

/** Context usage ring next to Send (Phase 94). All numbers come from the last real response and Ollama /api/ps. */
export function ContextRing() {
  const current = useApp((s) => s.current);
  const messages = useApp((s) => s.messages);
  const status = useApp((s) => s.status);
  const togglePanel = useApp((s) => s.togglePanel);
  const [open, setOpen] = useState(false);
  const gpu = useGpuLive(open, 4000);
  if (!current) return null;
  const lastA = [...messages].reverse().find((m) => m.role === 'assistant' && m.metrics);
  const m = lastA?.metrics ?? null;
  const used = m ? (m.prompt_eval_count ?? 0) + (m.eval_count ?? 0) : null;
  const loaded = status?.loaded?.find((l) => l.name === current.model);
  const max = current.options.num_ctx ?? loaded?.context_length ?? m?.num_ctx ?? null;
  const maxSrc = current.options.num_ctx ? 'задан в чате' : loaded?.context_length ? 'runtime Ollama' : m?.num_ctx ? 'из последнего запроса' : null;
  const pct = used != null && max ? Math.min(1, used / max) : null;
  const R = 8;
  const C = 2 * Math.PI * R;
  const color = pct == null ? 'var(--line)' : pct > 0.9 ? 'var(--danger)' : pct > 0.7 ? 'var(--warn)' : 'var(--accent)';
  const gpuPct = loaded?.size ? Math.round(((loaded.size_vram ?? 0) / loaded.size) * 100) : null;
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      width={300}
      align="right"
      label="Контекст и производительность"
      title={pct != null ? `Контекст: ${compact(used!)} из ${compact(max!)} (${Math.round(pct * 100)}%)` : used != null ? `Использовано ${compact(used)} токенов; лимит контекста неизвестен` : 'Контекст: нет данных до первого ответа'}
      trigger={
        <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
          <circle cx="10" cy="10" r={R} fill="none" stroke="var(--line)" strokeWidth="2.5" />
          {pct != null && <circle cx="10" cy="10" r={R} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${pct * C} ${C}`} transform="rotate(-90 10 10)" />}
        </svg>
      }
    >
      <div className="space-y-0.5 p-2 text-xs">
        <div className="pop-head -mx-0.5 px-0">Контекст</div>
        <Row k="Использовано" v={used != null ? `${used.toLocaleString()} ток.` : '—'} />
        <Row k="Максимум" v={max ? `${max.toLocaleString()} (${maxSrc})` : 'неизвестно'} />
        <Row k="Осталось" v={used != null && max ? `${Math.max(0, max - used).toLocaleString()} ток.` : '—'} />
        {pct != null && <div className="my-1 h-1.5 overflow-hidden rounded bg-line"><div className="h-full rounded" style={{ width: `${pct * 100}%`, background: color }} /></div>}
        <div className="text-[11px] text-faint">По последнему ответу: токены промпта + ответа. Следующее сообщение добавит свои.</div>
        <div className="pop-head -mx-0.5 mt-2 px-0">Последний ответ</div>
        <Row k="Скорость генерации" v={tokPerSec(m) ? `${tokPerSec(m)!.toFixed(1)} ток/с` : '—'} />
        <Row k="Обработка промпта" v={promptTokPerSec(m) ? `${promptTokPerSec(m)!.toFixed(0)} ток/с` : '—'} />
        <Row k="До первого токена" v={m?.ttft_ms != null ? `${(m.ttft_ms / 1000).toFixed(2)} с` : '—'} />
        <Row k="Загрузка модели" v={m ? sec(m.load_duration) : '—'} />
        <div className="pop-head -mx-0.5 mt-2 px-0">Железо</div>
        <Row k="Размещение модели" v={gpuPct != null ? `GPU ${gpuPct}% / CPU ${100 - gpuPct}%` : 'модель не загружена'} />
        <Row k="VRAM" v={gpu?.g?.memUsedMiB != null && gpu.g.memTotalMiB ? `${(gpu.g.memUsedMiB / 1024).toFixed(1)} / ${(gpu.g.memTotalMiB / 1024).toFixed(1)} ГБ` : gpu ? 'не измеряется' : '…'} />
        <Row k="Загрузка GPU" v={gpu?.g?.utilPct != null ? `${gpu.g.utilPct}%` : '—'} />
        <button className="btn btn-ghost mt-2 w-full justify-center" onClick={() => (setOpen(false), togglePanel('right'))}>Открыть панель диагностики</button>
      </div>
    </Popover>
  );
}

const Row = ({ k, v }: { k: string; v: string }) => (
  <div className="flex justify-between gap-3 py-0.5"><span className="text-muted">{k}</span><span className="text-right tabular-nums text-text">{v}</span></div>
);
