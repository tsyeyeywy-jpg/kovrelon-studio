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
  { icon: FolderGit2, title:'Projects', detail:'Files and editor', view:'projects', hue:'#9f8aff' },
  { icon: MousePointerClick, title:'Computer Use', detail:'PC control', view:'computer', hue:'#54c7e9' },
  { icon: GraduationCap, title:'Open test', detail:'Link or file', view:'education', hue:'#f4b77d' },
  { icon: Puzzle, title:'Skills', detail:'Your instructions', view:'skills', hue:'#59d4ab' },
] as const;
const EXAMPLES:Record<Mode,[typeof Code2,string,string]> = {
  chat:[Sparkles,'Start with an idea','Suggest three approaches to my problem and help me choose one. Task - '],
  plan:[ListChecks,'Make a plan','Break the task into stages, indicate risks and readiness criteria. Task - '],
  code:[Code2,'Write code','Implement the function, explain the interface and add tests. Function - '],
  build:[Hammer,'Check assembly','Study the project, find the build and test commands. Show commands before launch and troubleshoot errors.'],
  review:[SearchCheck,'Check changes','Check current project changes. Show errors by priority and suggest tests.'],
  optimization:[Gauge,'Find bottlenecks','Analyze the project and suggest how to measure and improve performance.'],
  vision:[Eye,'Expand the photo','Describe the attached image. Explain what is important on it and what to check next.'],
  media:[Clapperboard,'Parse media','Help create a summary of the transcript and highlight key points.'],
};

function StartScreen() {
  const { current, setView, setPalette, status } = useApp();
  const [Example, caption, prompt] = EXAMPLES[current?.mode ?? 'chat'];
  return <div className="studio-start">
    <div className="studio-start-inner">
      <div className="studio-hero">
        <div className="studio-eyebrow"><Sparkles size={15}/> Kovrelon Studio</div>
        <h1>Where do we start?</h1>
        <button onClick={() => setView('models')} title="Model management"><Boxes size={16}/>{current?.model || 'Select model'}<ArrowUpRight size={14}/></button>
      </div>
      {status && !status.connected && <button className="studio-warning" onClick={()=>setView('diagnostics')}>{status.error?.hint ?? 'No connection to Ollama. Open diagnostics'}</button>}
      <div className="studio-quick">
        {ACTIONS.map(({icon:Icon,title,detail,view,hue})=><button key={view} onClick={()=>setView(view)} style={{'--tone':hue} as React.CSSProperties}>
          <span><Icon size={20}/></span><ArrowUpRight className="studio-arrow" size={15}/>
          <strong>{title}</strong><small>{detail}</small>
        </button>)}
      </div>
      <div className="studio-prompts">
        <button onClick={()=>window.dispatchEvent(new CustomEvent('nexus:insert',{detail:prompt}))}><Example size={15}/>{caption}</button>
        <button onClick={()=>setView('prompts')}><ListChecks size={15}/>Prompt Library</button>
        <button onClick={()=>setPalette(true)}><Command size={14}/>All teams <kbd>Ctrl K</kbd></button>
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
      useApp.getState().toast('ok', `Saved to memory: ${m.content.slice(0, 120)}${m.content.length > 120 ? '…' : ''}`);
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
          <button className="badge pointer-events-auto bg-panel/90 text-cyan hover:text-text" title="Open original dialog" onClick={() => useApp.getState().openConversation(current.parentId!)}>
            ⑂ branch (up to #{current.forkedFromSeq})
          </button>
        )}
        <div className="pointer-events-auto empty:hidden flex gap-0.5 rounded-xl border border-line-soft bg-panel/80 p-0.5 backdrop-blur">
          {current && visible.length > 1 && (
            <button className="icon-btn" title="Remember: the local model briefly retells this chat, the retelling is stored in memory" disabled={remembering || !!stream} onClick={remember}>
              {remembering ? <Loader2 size={15} className="animate-spin" /> : <Brain size={15} />}
            </button>
          )}
          {current && <button className="icon-btn" title="Chat actions: timeline, file changes with rollback, context compression" aria-label="Chat actions" onClick={() => setActivity(true)}><History size={15} /></button>}
          {current && (
            <button className={`icon-btn ${current.systemPrompt ? 'text-accent' : ''}`} title={t('chat.system')} onClick={() => (setSys(current.systemPrompt ?? ''), setSysOpen(!sysOpen))}>
              <SlidersHorizontal size={15} />
            </button>
          )}
        </div>
      </div>

      {sysOpen && current && (
        <div className="mx-auto mt-14 w-full max-w-[920px] rounded-xl border border-line bg-panel px-4 py-3">
          <div className="label mb-1">{t('chat.system')} (added to the mode prompt {MODE_LABEL[current.mode]})</div>
          <textarea className="input min-h-20 font-mono text-xs" value={sys} onChange={(e) => setSys(e.target.value)} placeholder="For example: Answer briefly. Write code in C++20." />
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
