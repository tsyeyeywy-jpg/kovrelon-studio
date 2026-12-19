import { ComputerWorkspace } from './computer/ComputerWorkspace';
import { ResearchProgressCard } from './research/Sources';
import { useRef, useState } from 'react';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
import { Brain, History, Loader2, SlidersHorizontal, Code2, GraduationCap, MousePointerClick, FolderGit2, ArrowUpRight, Command, Sparkles, Boxes, Puzzle, ListChecks, Hammer, SearchCheck, Gauge, Eye, Clapperboard } from 'lucide-react';
import { ActivityPanel } from './ActivityPanel';
import { useApp } from '../store';
import { useT } from '../lib/i18n';
import { api, type Mode } from '../lib/api';
import { MessageItem } from './MessageItem';
import { Composer } from './Composer';


const ACTIONS = [
  { icon: FolderGit2, title:'Проекты', detail:'Файлы и редактор', view:'projects', hue:'#9f8aff' },
  { icon: MousePointerClick, title:'Computer Use', detail:'Управление ПК', view:'computer', hue:'#54c7e9' },
  { icon: GraduationCap, title:'Открыть тест', detail:'Ссылка или файл', view:'education', hue:'#f4b77d' },
  { icon: Puzzle, title:'Навыки', detail:'Свои инструкции', view:'skills', hue:'#59d4ab' },
] as const;
const EXAMPLES:Record<Mode,[typeof Code2,string,string]> = {
  chat:[Sparkles,'Начать с идеи','Предложи три подхода к моей задаче и помоги выбрать один. Задача — '],
  plan:[ListChecks,'Составить план','Разбей задачу на этапы, укажи риски и критерии готовности. Задача — '],
  code:[Code2,'Написать код','Реализуй функцию, объясни интерфейс и добавь тесты. Функция — '],
  build:[Hammer,'Проверить сборку','Изучи проект, найди команды сборки и тестов. Покажи команды до запуска и разберись с ошибками.'],
  review:[SearchCheck,'Проверить изменения','Проверь текущие изменения проекта. Покажи ошибки по приоритету и предложи тесты.'],
  optimization:[Gauge,'Найти узкие места','Проанализируй проект и предложи, как измерить и улучшить производительность.'],
  vision:[Eye,'Разобрать снимок','Опиши приложенное изображение. Объясни, что на нём важно и что проверить дальше.'],
  media:[Clapperboard,'Разобрать медиа','Помоги составить краткое содержание по расшифровке и выделить ключевые моменты.'],
};

function StartScreen() {
  const { current, setView, setPalette, status } = useApp();
  const [Example, caption, prompt] = EXAMPLES[current?.mode ?? 'chat'];
  return <div className="studio-start">
    <div className="studio-start-inner">
      <div className="studio-hero">
        <div className="studio-eyebrow"><Sparkles size={15}/> Kovrelon Studio</div>
        <h1>С чего начнём?</h1>
        <button onClick={() => setView('models')} title="Управление моделями"><Boxes size={16}/>{current?.model || 'Выбрать модель'}<ArrowUpRight size={14}/></button>
      </div>
      {status && !status.connected && <button className="studio-warning" onClick={()=>setView('diagnostics')}>{status.error?.hint ?? 'Нет соединения с Ollama. Открыть диагностику'}</button>}
      <div className="studio-quick">
        {ACTIONS.map(({icon:Icon,title,detail,view,hue})=><button key={view} onClick={()=>setView(view)} style={{'--tone':hue} as React.CSSProperties}>
          <span><Icon size={20}/></span><ArrowUpRight className="studio-arrow" size={15}/>
          <strong>{title}</strong><small>{detail}</small>
        </button>)}
      </div>
      <div className="studio-prompts">
        <button onClick={()=>window.dispatchEvent(new CustomEvent('nexus:insert',{detail:prompt}))}><Example size={15}/>{caption}</button>
        <button onClick={()=>setView('prompts')}><ListChecks size={15}/>Библиотека промптов</button>
        <button onClick={()=>setPalette(true)}><Command size={14}/>Все команды <kbd>Ctrl K</kbd></button>
      </div>
    </div>
  </div>;
}

const MODE_LABEL: Record<Mode, string> = { chat: 'CHAT', code: 'CODE', plan: 'PLAN', build: 'BUILD', review: 'REVIEW', optimization: 'OPTIMIZATION', vision: 'VISION', media: 'MEDIA' };

export function ChatView() {
  const t = useT();
  const { current, messages, stream, updateConversation } = useApp();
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
    <section className="studio-chat relative flex min-w-0 flex-1 flex-col" aria-label="chat">
      {/* Title lives in the tab (top bar); chat actions stay in a small toolbar (0.9). */}
      <div className="studio-history pointer-events-none absolute right-4 top-3 z-10 flex gap-1">
        {current?.parentId && (
          <button className="badge pointer-events-auto bg-panel/90 text-cyan hover:text-text" title="Открыть исходный диалог" onClick={() => useApp.getState().openConversation(current.parentId!)}>
            ⑂ ветка (до #{current.forkedFromSeq})
          </button>
        )}
        <div className="pointer-events-auto empty:hidden flex gap-0.5 rounded-xl border border-line-soft bg-panel/80 p-0.5 backdrop-blur">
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
          <StartScreen />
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
