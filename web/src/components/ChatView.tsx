import { ComputerWorkspace } from './computer/ComputerWorkspace';
import { ResearchProgressCard } from './research/Sources';
import { useRef, useState } from 'react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { Brain, History, Loader2, SlidersHorizontal, Code2, Globe, MousePointerClick, FileSearch } from 'lucide-react';
import { ActivityPanel } from './ActivityPanel';
import { useApp } from '../store';
import { useT } from '../lib/i18n';
import { api, type Mode } from '../lib/api';
import { MessageItem } from './MessageItem';
import { Composer } from './Composer';
import { Logo } from './Logo';

const SUGGEST = [
  { icon: Code2, text: 'Отрефактори app.py: добавь потоковые ответы от Ollama и эндпоинт /chat' },
  { icon: FileSearch, text: 'Проверь по документации Microsoft, что возвращает ID3D12Device::CreateCommittedResource' },
  { icon: Globe, text: 'Найди в интернете и сравни, как увеличить контекст num_ctx в Ollama' },
  { icon: MousePointerClick, text: 'Открой Блокнот и напиши в нём список покупок' },
];

const MODE_LABEL: Record<Mode, string> = { chat: 'CHAT', code: 'CODE', plan: 'PLAN', build: 'BUILD', review: 'REVIEW', optimization: 'OPTIMIZATION', vision: 'VISION', media: 'MEDIA' };

export function ChatView() {
  const t = useT();
  const { current, messages, stream, updateConversation, status } = useApp();
  const research = useApp((s) => (s.stream && s.stream.conversationId === s.currentId && !s.stream.messageId ? s.stream.research : undefined));
  const ref = useRef<VirtuosoHandle>(null);
  const [sysOpen, setSysOpen] = useState(false);
  const [sys, setSys] = useState('');
  const [remembering, setRemembering] = useState(false);
  const [activity, setActivity] = useState(false);
  /** Phase 73: summarise this chat with the local model and keep the summary in local memory. */
  const remember = async () => {
    if (!current) return;
    setRemembering(true);
    try {
      const m = await api.rememberConversation(current.id);
      useApp.getState().toast('ok', `Сохранено в память: ${m.content.slice(0, 120)}${m.content.length > 120 ? '…' : ''}`);
    } catch (e) {
      useApp.getState().toast('error', (e as Error).message);
    } finally {
      setRemembering(false);
    }
  };
  const visible = messages.filter((m) => m.role !== 'system');

  return (
    <section className="relative flex min-w-0 flex-1 flex-col" aria-label="chat">
      {/* Title lives in the tab (top bar); chat actions stay in a small toolbar (0.9). */}
      <div className="pointer-events-none absolute right-4 top-3 z-10 flex gap-1">
        {current?.parentId && (
          <button className="badge pointer-events-auto bg-panel/90 text-cyan hover:text-text" title="Открыть исходный диалог" onClick={() => useApp.getState().openConversation(current.parentId!)}>
            ⑂ ветка (до #{current.forkedFromSeq})
          </button>
        )}
        <div className="pointer-events-auto flex gap-0.5 rounded-xl border border-line-soft bg-panel/80 p-0.5 backdrop-blur">
          {current && visible.length > 1 && (
            <button className="icon-btn" title="Запомнить: локальная модель кратко пересказывает этот чат, пересказ сохраняется в памяти" disabled={remembering || !!stream} onClick={remember}>
              {remembering ? <Loader2 size={15} className="animate-spin" /> : <Brain size={15} />}
            </button>
          )}
          {current && <button className="icon-btn" title="Действия в чате: таймлайн, изменения файлов с откатом, сжатие контекста" aria-label="Действия в чате" onClick={() => setActivity(true)}><History size={15} /></button>}
          {current && (
            <button className={`icon-btn ${current.systemPrompt ? 'text-accent' : ''}`} title={t('chat.system')} onClick={() => (setSys(current.systemPrompt ?? ''), setSysOpen(!sysOpen))}>
              <SlidersHorizontal size={15} />
            </button>
          )}
        </div>
      </div>

      {sysOpen && current && (
        <div className="mx-auto mt-14 w-full max-w-[920px] rounded-xl border border-line bg-panel px-4 py-3">
          <div className="label mb-1">{t('chat.system')} (добавляется к промпту режима {MODE_LABEL[current.mode]})</div>
          <textarea className="input min-h-20 font-mono text-xs" value={sys} onChange={(e) => setSys(e.target.value)} placeholder="Например: Отвечай кратко. Пиши код на C++20." />
          <div className="mt-2 flex gap-2">
            <button className="btn btn-primary" onClick={() => (updateConversation(current.id, { systemPrompt: sys.trim() || null }), setSysOpen(false))}>{t('settings.save')}</button>
            <button className="btn" onClick={() => setSysOpen(false)}>{t('chat.cancel')}</button>
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1">
        {visible.length === 0 ? (
          <div className="grid h-full place-items-center px-6">
            <div className="w-full max-w-xl text-center">
              <div className="mx-auto mb-5 w-fit"><Logo size={60} /></div>
              <h1 className="mb-1.5 text-2xl font-semibold tracking-tight">{t('chat.welcome')}</h1>
              <p className="text-[14px] text-muted">{t('chat.welcomeSub')}</p>
              {status && !status.connected && <p className="mt-3 text-sm text-danger">{status.error?.hint ?? status.error?.message}</p>}
              <div className="mt-6 grid gap-2 text-left sm:grid-cols-2">
                {SUGGEST.map((x) => (
                  <button key={x.text} className="surface-flat flex items-start gap-2.5 p-3 text-[13px] text-muted hover:border-line hover:text-text" onClick={() => window.dispatchEvent(new CustomEvent('nexus:insert', { detail: x.text }))}>
                    <x.icon size={16} className="mt-0.5 shrink-0" style={{ color: 'var(--accent-soft)' }} /> {x.text}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <Virtuoso
            ref={ref}
            data={visible}
            followOutput={(atBottom) => (atBottom ? 'auto' : false)}
            initialTopMostItemIndex={visible.length - 1}
            computeItemKey={(_, m) => m.id}
            itemContent={(i, m) => <MessageItem m={m} isLast={i === visible.length - 1} streaming={!!stream && stream.messageId === m.id} />}
            components={{ Header: () => <div className="h-14" />, Footer: () => <div className="h-4" /> }}
          />
        )}
      </div>
      {activity && current && <ActivityPanel conv={current} onClose={() => setActivity(false)} />}
      {research && research.length > 0 && <div className="px-3 sm:px-4"><ResearchProgressCard steps={research} /></div>}
      <ComputerWorkspace />
      <Composer />
    </section>
  );
}
