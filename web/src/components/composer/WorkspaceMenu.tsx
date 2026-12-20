import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ExternalLink, FolderGit2, FolderOpen, FolderPlus, GitBranch, Search } from 'lucide-react';
import { useApp } from '../../store';
import { api, type Project } from '../../lib/api';
import { desktop } from '../../lib/desktop';
import { promptDialog } from '../Dialogs';
import { MenuItem, Popover } from './Popover';

function GhIcon({ size = 14, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden className={className}>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

type Git = Awaited<ReturnType<typeof api.gitStatus>>;

/** "owner/repo" from a GitHub remote URL (https or ssh); null for other hosts. */
function githubSlug(url: string): string | null {
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * Which folder or repository the chat works in: the chat's own folder or a project.
 * Tools of the chat (files, search, commands, git) only reach the chosen folder.
 */
export function WorkspaceMenu() {
  const { current, updateConversation, toast, setView, openInProject } = useApp();
  const [open, setOpen] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [git, setGit] = useState<Record<string, Git | null>>({});
  const [q, setQ] = useState('');
  const load = () => api.projects().then((r) => setProjects(r.projects)).catch(() => setProjects([]));
  useEffect(() => {
    if (!projects) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!open) return;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Git status only for projects shown in the open menu (a few local git calls, no network).
  const shown = useMemo(() => (projects ?? []).filter((p) => `${p.name} ${p.root}`.toLowerCase().includes(q.toLowerCase())).slice(0, 12), [projects, q]);
  useEffect(() => {
    if (!open) return;
    for (const p of shown) {
      if (!p.exists || p.id in git) continue;
      setGit((g) => ({ ...g, [p.id]: null }));
      api.gitStatus(p.id).then((s) => setGit((g) => ({ ...g, [p.id]: s }))).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shown]);
  // The bound project's status is also shown on the chip itself.
  useEffect(() => {
    const id = current?.projectId;
    if (!id || id in git) return;
    api.gitStatus(id).then((s) => setGit((g) => ({ ...g, [id]: s }))).catch(() => setGit((g) => ({ ...g, [id]: null })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.projectId]);

  if (!current) return null;
  const proj = projects?.find((p) => p.id === current.projectId) ?? null;
  const st = current.projectId ? git[current.projectId] : null;
  const bind = (projectId: string | null) => {
    updateConversation(current.id, { projectId });
    setOpen(false);
  };
  const addFolder = async () => {
    const d = desktop();
    const path = d ? await d.pickFolder('Project or repository folder').catch(() => null) : await promptDialog({ title: 'Open folder', body: 'Path to the project folder or git repository on this computer', placeholder: 'D:\\Projects\\CognacEngine' });
    if (!path) return;
    try {
      const p = await api.addProject(path);
      await load();
      bind(p.id);
      toast('ok', `Chat works in ${p.root}`);
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  const label = proj?.name ?? (current.projectId ? 'Project' : 'Chat folder');

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      width={380}
      title={proj ? `Chat works in ${proj.root}${st?.branch ? ` (branch ${st.branch})` : ''}` : 'Where does chat work with files: chat folder or project/repository'}
      label="Working folder and repository"
      trigger={
        <>
          {current.projectId ? <FolderGit2 size={14} className="text-cyan" /> : <FolderOpen size={14} className="text-faint" />}
          <span className="hidden max-w-[140px] truncate xl:inline">{label}</span>
          {st?.branch && <span className="hidden max-w-[90px] truncate text-[11px] text-faint 2xl:inline">· {st.branch}</span>}
          <ChevronDown size={12} className="text-faint" />
        </>
      }
    >
      <div className="pop-head">Working folder and repository</div>
      <div className="px-2 pb-1">
        <label className="flex items-center gap-2 rounded-lg border border-line bg-bg px-2">
          <Search size={13} className="text-faint" />
          <input autoFocus className="w-full bg-transparent py-1.5 text-[13px] outline-none" placeholder="Find a project..." value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a project" />
        </label>
      </div>
      <div className="space-y-0.5 px-1.5 pb-1.5">
        <MenuItem active={!current.projectId} onClick={() => bind(null)}>
          <FolderOpen size={15} className="mt-0.5 shrink-0 text-faint" />
          <span className="min-w-0">
            <span className="block text-[13px] text-text">This chat folder</span>
            <span className="block text-[11.5px] text-faint">Separate folder for chat files; you can download ZIP</span>
          </span>
        </MenuItem>
        {projects === null && <div className="px-2.5 py-2 text-xs text-faint">Loading…</div>}
        {shown.map((p) => {
          const g = git[p.id];
          const gh = g?.remotes.map((r) => githubSlug(r.url)).find(Boolean) ?? null;
          const changed = g?.files.length ?? 0;
          return (
            <MenuItem key={p.id} active={current.projectId === p.id} disabled={!p.exists} onClick={() => bind(p.id)} title={p.exists ? p.root : `Folder not found: ${p.root}`}>
              {gh ? <GhIcon size={15} className="mt-0.5 shrink-0 text-text" /> : <FolderGit2 size={15} className="mt-0.5 shrink-0 text-cyan" />}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-[13px] text-text">{p.name}</span>
                  {gh && <span className="truncate text-[11px] text-faint">{gh}</span>}
                </span>
                <span className="block truncate text-[11.5px] text-faint">{p.exists ? p.root : 'folder not found'}</span>
                {g && g.repo && (
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
                    <span className="flex items-center gap-1"><GitBranch size={11} />{g.branch ?? (g.detached ? 'detached' : '—')}</span>
                    {changed > 0 && <span className="text-warn">changed {changed}</span>}
                    {g.upstream && (g.ahead > 0 || g.behind > 0) && <span>↑{g.ahead} ↓{g.behind}</span>}
                  </span>
                )}
                {g && !g.repo && <span className="mt-0.5 block text-[11px] text-faint">not a git repository</span>}
              </span>
            </MenuItem>
          );
        })}
        {projects && projects.length === 0 && <div className="px-2.5 py-2 text-xs text-faint">There are no projects yet. Open the folder or clone the repository.</div>}
        {projects && projects.length > 0 && shown.length === 0 && <div className="px-2.5 py-2 text-xs text-faint">Nothing found.</div>}
      </div>
      <div className="flex flex-wrap gap-1 border-t border-line-soft px-2 py-2">
        <button type="button" className="btn text-xs" onClick={addFolder}><FolderPlus size={13} /> Open folder...</button>
        <button type="button" className="btn text-xs" onClick={() => (setOpen(false), setView('github'))} title="List your GitHub repositories and clone"><GhIcon size={13} /> Clone from GitHub</button>
        {current.projectId && (
          <button type="button" className="btn text-xs" onClick={() => (setOpen(false), openInProject({ projectId: current.projectId! }))} title="Open project in editor"><ExternalLink size={13} /> In the editor</button>
        )}
      </div>
      <p className="px-3 pb-2 text-[11px] leading-snug text-faint">Chat tools only read and change files in the selected folder. Push and pull requests - only after your confirmation.</p>
    </Popover>
  );
}
