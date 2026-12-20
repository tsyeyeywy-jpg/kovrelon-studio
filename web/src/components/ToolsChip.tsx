import { useEffect, useState } from 'react';
import { Wrench, FolderOpen, FolderGit2, ChevronDown } from 'lucide-react';
import { useApp, selectCurrentModel } from '../store';
import { api, type Project } from '../lib/api';
import { Popover } from './composer/Popover';

export const VERDICT: Record<string, { label: string; cls: string; hint: string }> = {
  reliable: { label: 'reliably', cls: 'text-ok', hint: 'The model called the tools normally, the file was created and read' },
  adapter: { label: 'via adapter', cls: 'text-cyan', hint: 'The model writes calls in text; Kovrelon recognizes them with an adapter' },
  partial: { label: 'partially', cls: 'text-warn', hint: 'There were challenges, but the test did not pass completely' },
  failed: { label: 'didn\'t pass', cls: 'text-danger', hint: 'The file was not created or the answer is incorrect: manual mode is better' },
  unsupported: { label: 'no tools', cls: 'text-faint', hint: 'Ollama does not report "tools" capability for this model' },
};

/** The chat's effective tool policy: what the server will actually do. */
export function useToolPolicy(): { supports: boolean; choice: 'off' | 'ask' | 'auto' | undefined; defaultChoice: 'off' | 'ask' | 'auto'; effective: 'off' | 'ask' | 'auto' } {
  const current = useApp((s) => s.current);
  const model = useApp(selectCurrentModel);
  const settings = useApp((s) => s.settings);
  const supports = !!model?.profile?.capabilities.includes('tools');
  const choice = current?.options.tools;
  const defaultChoice = (settings?.chatTools ?? 'auto') as 'off' | 'ask' | 'auto';
  const effective = !supports ? 'off' : (choice ?? (current?.projectId ? 'ask' : defaultChoice));
  return { supports, choice, defaultChoice, effective };
}

/**
 * Composer chip: tool mode for this chat (Off / Ask / Auto), where the files go
 * (the chat's own folder or a project), and the honest state for the model.
 */
export function ToolsChip() {
  const current = useApp((s) => s.current);
  const model = useApp(selectCurrentModel);
  const tests = useApp((s) => s.toolTests);
  const update = useApp((s) => s.updateConversation);
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[]>([]);
  const { supports, choice, defaultChoice, effective } = useToolPolicy();
  useEffect(() => {
    if (open) void api.projects().then((r) => setProjects(r.projects.filter((p) => p.exists))).catch(() => {});
  }, [open]);
  if (!current || !model) return null;

  const proj = projects.find((p) => p.id === current.projectId);
  const test = tests[model.name];
  const label = !supports ? 'manually' : effective === 'off' ? 'off' : effective === 'ask' ? 'ask' : 'auto';
  const setMode = (v: '' | 'off' | 'ask' | 'auto') => update(current.id, { options: { ...current.options, tools: v || undefined } });

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      width={340}
      label="Tools and working folder"
      title={`Tools: ${label}${current.projectId ? ' · project' : ''}`}
      trigger={<><Wrench size={14} className={supports && effective !== 'off' ? 'text-accent' : 'text-faint'} /><span className="hidden md:inline">{label}</span>{current.projectId ? <FolderGit2 size={12} className="text-cyan" /> : null}<ChevronDown size={12} className="text-faint" /></>}
    >
      <div className="p-2 text-xs">
          <div className="mb-1 font-medium text-text">Model Tools</div>
          {!supports ? (
            <div className="mb-2 rounded border border-warn/40 bg-warn/10 p-2 text-warn">
              Ollama does not report tool support for {model.name}. The model will not be able to create files itself: save the code with the “Save to file” button under the code block.
            </div>
          ) : (
            <div className="mb-2 grid grid-cols-3 gap-1">
              {([['', `As in settings (${defaultChoice === 'off' ? 'off' : defaultChoice === 'ask' ? 'ask' : 'auto'})`], ['off', 'Off'], ['ask', 'Ask'], ['auto', 'Auto']] as const).map(([v, l]) => (
                <button key={v} onClick={() => setMode(v)} className={`rounded-md border px-1 py-1 ${(choice ?? '') === v ? 'border-accent bg-accent/15 text-text' : 'border-line text-muted hover:text-text'} ${v === '' ? 'col-span-3' : ''}`}>{l}</button>
              ))}
            </div>
          )}
          <div className="mb-2 text-faint">
            “Ask” - each file change is shown before it is applied. “Auto” – creation and editing without question; deletions, commands and actions outside the folder always require confirmation.
          </div>
          {test && (
            <div className="mb-2" title={VERDICT[test.verdict]?.hint}>
              Checking tools: <b className={VERDICT[test.verdict]?.cls}>{VERDICT[test.verdict]?.label}</b> <span className="text-faint">({new Date(test.at).toLocaleDateString()})</span>
            </div>
          )}
          <div className="mb-1 mt-3 font-medium text-text">Working folder</div>
          <label className="flex items-center gap-2">
            {current.projectId ? <FolderGit2 size={13} className="text-cyan" /> : <FolderOpen size={13} className="text-faint" />}
            <select className="input flex-1 py-1 text-xs" value={current.projectId ?? ''} onChange={(e) => update(current.id, { projectId: e.target.value || null })} aria-label="Chat working folder">
              <option value="">This chat folder</option>
              {current.projectId && !proj && <option value={current.projectId}>Project</option>}
              {projects.map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}
            </select>
          </label>
          <div className="mt-1 break-all text-faint">{proj ? proj.root : 'Chat files are stored in data/files/<chat>; they can be downloaded as a ZIP archive.'}</div>
      </div>
    </Popover>
  );
}
