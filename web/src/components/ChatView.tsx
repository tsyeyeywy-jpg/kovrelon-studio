import { ComputerBanner } from './ComputerBanner';
import { useRef, useState } from 'react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { Activity, Brain, History, Loader2, SlidersHorizontal } from 'lucide-react';
import { ActivityPanel } from './ActivityPanel';
import { useApp } from '../store';
import { useT } from '../lib/i18n';
import { api, type Mode } from '../lib/api';
import { MessageItem } from './MessageItem';
import { Composer } from './Composer';
import { Logo } from './Logo';

const MODE_LABEL: Record<Mode, string> = { chat: 'CHAT', code: 'CODE', plan: 'PLAN', build: 'BUILD', review: 'REVIEW', optimization: 'OPTIMIZATION', vision: 'VISION', media: 'MEDIA' };

export function ChatView() {
  const t = useT();
  const { current, messages, stream, updateConversation, togglePanel, status, panels } = useApp();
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
    <section className="flex min-w-0 flex-1 flex-col bg-bg" aria-label="chat">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line-soft px-4">
        <h2 className="min-w-0 truncate text-[13.5px] font-medium text-text" title={current?.title}>{current?.title ?? 'Новый чат'}</h2>
        {current?.parentId && (
          <button className="chip text-cyan hover:text-text" title="Открыть исходный диалог" onClick={() => useApp.getState().openConversation(current.parentId!)}>
            ⑂ ветка (до сообщения #{current.forkedFromSeq})
          </button>
        )}
        <div className="flex-1" />
        {current && visible.length > 1 && (
          <button className="icon-btn" title="Запомнить: локальная модель кратко пересказывает этот чат, пересказ сохраняется в памяти" disabled={remembering || !!stream} onClick={remember}>
            {remembering ? <Loader2 size={16} className="animate-spin" /> : <Brain size={16} />}
          </button>
        )}
        {current && (
          <button className="icon-btn" title="Действия в чате: таймлайн, изменения файлов с откатом, сжатие контекста" aria-label="Действия в чате" onClick={() => setActivity(true)}><History size={16} /></button>
        )}
        {current && (
          <button className={`icon-btn ${current.systemPrompt ? 'text-accent' : ''}`} title={t('chat.system')} onClick={() => (setSys(current.systemPrompt ?? ''), setSysOpen(!sysOpen))}>
            <SlidersHorizontal size={16} />
          </button>
        )}
        <button className={`icon-btn ${panels.right ? 'text-accent' : ''}`} title="Панель диагностики (Ctrl+])" aria-pressed={panels.right} onClick={() => togglePanel('right')}><Activity size={16} /></button>
      </header>

      {sysOpen && current && (
        <div className="border-b border-line bg-panel px-4 py-3">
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
            <div className="max-w-md text-center">
              <div className="mx-auto mb-4 w-fit"><Logo size={56} /></div>
              <h1 className="mb-1 text-xl font-semibold">{t('chat.welcome')}</h1>
              <p className="text-sm text-muted">{t('chat.welcomeSub')}</p>
              {status && !status.connected && <p className="mt-3 text-sm text-danger">{status.error?.hint ?? status.error?.message}</p>}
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
            components={{ Footer: () => <div className="h-4" /> }}
          />
        )}
      </div>
      {activity && current && <ActivityPanel conv={current} onClose={() => setActivity(false)} />}
      <ComputerBanner />
      <Composer />
    </section>
  );
}
