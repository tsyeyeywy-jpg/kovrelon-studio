import { useCallback, useEffect, useState } from 'react';
import { GitBranch, RefreshCw, Upload, GitPullRequest, KeyRound, Check, Plus, LogOut, ShieldCheck, ExternalLink } from 'lucide-react';
import { api, type DeviceFlow, type GitHubStatus, type Project } from '../lib/api';
import { desktop } from '../lib/desktop';
import { useApp } from '../store';
import { confirmDialog, promptDialog } from '../components/Dialogs';
import { DiffText } from '../components/AgentPanel';

type Status = Awaited<ReturnType<typeof api.gitStatus>>;

export default function GitPage() {
  const toast = useApp((s) => s.toast);
  const [projects, setProjects] = useState<Project[]>([]);
  const [pid, setPid] = useState<string>('');
  const [st, setSt] = useState<Status | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [diff, setDiff] = useState('');
  const [msg, setMsg] = useState('');
  const [log, setLog] = useState<Awaited<ReturnType<typeof api.gitLog>>['commits']>([]);
  const [branches, setBranches] = useState<Awaited<ReturnType<typeof api.gitBranches>>['branches']>([]);
  const [gh, setGh] = useState<GitHubStatus | null>(null);
  const err = (e: unknown) => toast('error', (e as Error).message);

  useEffect(() => {
    api.projects().then((r) => (setProjects(r.projects), setPid((p) => p || r.projects[0]?.id || ''))).catch(err);
    api.githubStatus().then(setGh).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const refresh = useCallback(async () => {
    if (!pid) return;
    try {
      const s = await api.gitStatus(pid);
      setSt(s);
      if (s.repo) {
        setLog((await api.gitLog(pid)).commits);
        setBranches((await api.gitBranches(pid)).branches);
      }
    } catch (e) {
      err(e);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid]);
  useEffect(() => void refresh(), [refresh]);
  useEffect(() => {
    if (!pid || !sel) return setDiff('');
    const f = st?.files.find((x) => x.path === sel);
    const staged = !!f && f.index !== '.' && f.index !== '?' && f.worktree === '.';
    api.gitDiff(pid, sel, staged).then((r) => setDiff(r.diff || (f?.index === '?' ? '(new file, not tracked yet)' : '(no changes)')), err);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, sel, st]);

  const staged = st?.files.filter((f) => f.index !== '.' && f.index !== '?') ?? [];
  const unstaged = st?.files.filter((f) => f.worktree !== '.' || f.index === '?') ?? [];
  const push = async () => {
    if (!st?.branch) return;
    const remote = st.remotes[0]?.name ?? 'origin';
    if (!(await confirmDialog({ title: `Submit thread ${st.branch} in ${remote}?`, body: `This will change the remote repository (${st.remotes[0]?.url ?? remote}). Commits to be sent: ${st.ahead || 'unknown (no upstream)'}. The action cannot be canceled from Kovrelon.`, okLabel: 'Send (push)' }))) return;
    try {
      const r = await api.gitPush(pid, remote, st.branch, !st.upstream);
      toast('ok', r.output.split('\n').slice(-1)[0] || 'Sent');
      void refresh();
    } catch (e) {
      err(e);
    }
  };
  const pr = async () => {
    if (!st?.branch) return;
    const title = await promptDialog({ title: 'Pull request header', defaultValue: log[0]?.subject ?? st.branch, okLabel: 'Next' });
    if (!title) return;
    const base = await promptDialog({ title: 'Which branch (base)?', defaultValue: branches.find((b) => ['main', 'master', 'develop'].includes(b.name))?.name ?? 'main', okLabel: 'Next' });
    if (!base) return;
    const remote = st.remotes.find((r) => /github\.com/.test(r.url))?.name ?? 'origin';
    if (!(await confirmDialog({ title: 'Create a draft pull request on GitHub?', body: `«${title}»: ${st.branch} → ${base} in ${st.remotes.find((r) => r.name === remote)?.url}. The PR will be created as a draft. This is a public action on a remote repository.`, okLabel: 'Create PR' }))) return;
    try {
      const r = await api.githubCreatePull(pid, { title, body: 'Created in Kovrelon Studio.', head: st.branch, base, draft: true, remote });
      toast('ok', `PR #${r.number}: ${r.url}`);
    } catch (e) {
      err(e);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-bg p-6">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">Git and GitHub</h1>
          <select className="input w-64" value={pid} onChange={(e) => setPid(e.target.value)} aria-label="Project">
            {projects.length === 0 && <option value="">First open the project in the Projects section</option>}
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="icon-btn" onClick={refresh} title="Update"><RefreshCw size={14} /></button>
          <div className="flex-1" />
          <GitHubAuth gh={gh} setGh={setGh} />
        </div>
        {gh?.connected && <RepoList onCloned={async (pr) => (setProjects((await api.projects()).projects), setPid(pr.id))} />}

        {st && !st.repo && <div className="card p-5 text-sm text-muted">This folder is not a git repository. Execute <code>git init</code> in the project folder.</div>}
        {st?.repo && (
          <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
            <div className="space-y-3">
              <div className="card p-3 text-sm">
                <div className="flex items-center gap-2"><GitBranch size={14} className="text-accent" /><b>{st.branch}</b>{st.upstream && <span className="text-xs text-faint">→ {st.upstream}</span>}</div>
                <div className="mt-1 text-xs text-faint">{st.upstream ? `ahead on ${st.ahead}, behind on ${st.behind}` : 'no upstream branch'}</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <select className="input flex-1" value={st.branch ?? ''} onChange={(e) => api.gitSwitch(pid, e.target.value).then(refresh, err)} aria-label="Branch">
                    {branches.map((b) => <option key={b.name}>{b.name}</option>)}
                  </select>
                  <button className="btn" onClick={async () => { const n = await promptDialog({ title: 'New thread', placeholder: 'feature/shadows' }); if (n) api.gitBranch(pid, n).then(refresh, err); }}><Plus size={13} /></button>
                </div>
                <div className="mt-2 flex gap-1.5">
                  <button className="btn flex-1 justify-center" disabled={!st.remotes.length} onClick={push} title="With confirmation"><Upload size={13} /> Push</button>
                  <button className="btn flex-1 justify-center" disabled={!gh?.connected} onClick={pr} title={gh?.connected ? 'With confirmation' : 'Connect GitHub'}><GitPullRequest size={13} /> PR</button>
                </div>
              </div>
              <FileList title={`Prepared (${staged.length})`} files={staged} sel={sel} setSel={setSel} action="−" onAction={(p) => api.gitStage(pid, p, true).then(refresh, err)} />
              <FileList title={`Changed (${unstaged.length})`} files={unstaged} sel={sel} setSel={setSel} action="+" onAction={(p) => api.gitStage(pid, p).then(refresh, err)} />
              <div className="card p-3">
                <textarea className="input w-full" rows={3} placeholder="Commit message" value={msg} onChange={(e) => setMsg(e.target.value)} />
                <button className="btn btn-primary mt-2 w-full justify-center" disabled={!msg.trim() || !staged.length} onClick={() => api.gitCommit(pid, msg).then((r) => (toast('ok', `Commit ${r.commit.short}`), setMsg(''), refresh()), err)}><Check size={13} /> Commit ({staged.length})</button>
                <div className="mt-1 text-[11px] text-faint">The commit is local. It will get to GitHub only after Push.</div>
              </div>
            </div>
            <div className="space-y-3">
              <div className="card min-h-[200px] p-3">
                <div className="mb-2 font-mono text-xs text-muted">{sel ?? 'Select a file to see changes'}</div>
                {diff && <DiffText diff={diff} max={520} />}
              </div>
              <div className="card p-3">
                <div className="mb-2 text-sm font-medium">History</div>
                <div className="max-h-72 space-y-0.5 overflow-y-auto font-mono text-[11.5px]">
                  {log.map((c) => <div key={c.hash} className="truncate"><span className="text-accent">{c.short}</span> <span className="text-faint">{c.date.slice(0, 16).replace('T', ' ')}</span> {c.subject} <span className="text-faint">— {c.author}</span></div>)}
                  {!log.length && <div className="text-faint">There are no commits yet.</div>}
                </div>
              </div>
              {gh?.connected && st.remotes.length > 0 && <IssuesCard pid={pid} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function FileList({ title, files, sel, setSel, action, onAction }: { title: string; files: Status['files']; sel: string | null; setSel: (p: string) => void; action: string; onAction: (paths: string[]) => void }) {
  return (
    <div className="card p-2 text-xs">
      <div className="mb-1 flex items-center px-1 text-muted"><span className="flex-1">{title}</span>{files.length > 0 && <button className="btn h-6 px-2" onClick={() => onAction(files.map((f) => f.path))}>{action} everything</button>}</div>
      <div className="max-h-56 overflow-y-auto">
        {files.map((f) => (
          <div key={f.path} className={`flex items-center gap-1 rounded px-1 py-0.5 ${sel === f.path ? 'bg-hover' : ''}`}>
            <span className={`w-4 font-mono ${f.index === '?' ? 'text-ok' : f.worktree === 'D' || f.index === 'D' ? 'text-danger' : 'text-accent'}`}>{f.index === '?' ? 'U' : f.index !== '.' ? f.index : f.worktree}</span>
            <button className="min-w-0 flex-1 truncate text-left" onClick={() => setSel(f.path)} title={f.path}>{f.path}</button>
            <button className="icon-btn h-5 w-5" onClick={() => onAction([f.path])}>{action}</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function GitHubAuth({ gh, setGh }: { gh: GitHubStatus | null; setGh: (s: GitHubStatus) => void }) {
  const toast = useApp((s) => s.toast);
  const [open, setOpen] = useState(false);
  if (gh?.connected && gh.account)
    return (
      <div className="relative flex items-center gap-2 text-sm">
        <button className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-hover" onClick={() => setOpen((o) => !o)}>
          {gh.account.avatar ? <img src={gh.account.avatar} alt="" className="h-5 w-5 rounded-full" /> : <ShieldCheck size={15} className="text-ok" />}
          <b>{gh.login}</b>
        </button>
        {open && (
          <div className="absolute right-0 top-full z-30 mt-1 w-80 rounded-lg border border-line bg-elevated p-3 text-xs shadow-xl">
            <div className="mb-2 text-faint">Token {gh.protection === 'dpapi' ? 'encrypted by DPAPI Windows' : 'encrypted with a key in the data folder'} and is not transmitted to the model. Rights: {gh.account.scopes.join(', ') || '—'}.</div>
            {gh.accounts.map((a) => (
              <div key={a.login} className="flex items-center gap-2 py-1">
                <span className={`flex-1 ${a.active ? 'text-text' : 'text-muted'}`}>{a.login}{a.method === 'pat' ? ' (token)' : ''}{a.needsReauth ? ' - re-entry required' : ''}</span>
                {!a.active && <button className="btn btn-ghost px-2 py-0.5" onClick={async () => setGh(await api.githubActivate(a.login))}>Make active</button>}
                <button className="icon-btn" title="Logout and delete token" onClick={async () => setGh(await api.githubRemove(a.login))}><LogOut size={13} /></button>
              </div>
            ))}
            <div className="mt-2 border-t border-line pt-2"><DeviceLogin gh={gh} onDone={setGh} compact /></div>
          </div>
        )}
      </div>
    );
  return (
    <div className="relative">
      <button className="btn btn-primary" onClick={() => setOpen((o) => !o)}><GithubMark size={14} /> Login via GitHub</button>
      {open && (
        <div className="absolute right-0 top-full z-30 mt-1 w-96 rounded-lg border border-line bg-elevated p-3 text-xs shadow-xl">
          <DeviceLogin gh={gh} onDone={(s) => (setGh(s), s.connected && setOpen(false), s.connected && toast('ok', `GitHub: logged in as ${s.login}`))} />
          <TokenFallback onDone={(s) => (setGh(s), setOpen(false))} />
        </div>
      )}
    </div>
  );
}

/** OAuth device flow: GitHub shows a code page; no password or token is typed into Kovrelon. */
function DeviceLogin({ gh, onDone, compact }: { gh: GitHubStatus | null; onDone: (s: GitHubStatus) => void; compact?: boolean }) {
  const toast = useApp((s) => s.toast);
  const [flow, setFlow] = useState<DeviceFlow | null>(null);
  const [priv, setPriv] = useState(true);
  const [cid, setCid] = useState('');
  useEffect(() => {
    if (!flow || flow.state !== 'pending') return;
    const t = setInterval(async () => {
      try {
        const f = await api.githubDeviceStatus(flow.id);
        setFlow(f);
        if (f.state === 'success') onDone(await api.githubStatus());
      } catch {
        /* keep polling */
      }
    }, Math.max(2, flow.interval) * 1000);
    return () => clearInterval(t);
  }, [flow, onDone]);
  useEffect(() => () => void (flow?.state === 'pending' && api.githubDeviceCancel(flow.id).catch(() => {})), [flow]);
  if (gh && !gh.configured)
    return (
      <div className="space-y-2">
        <div className="font-medium text-text">You need the Client ID of your OAuth App</div>
        <div className="text-faint">An open source program cannot store an OAuth secret, so login is done through your OAuth App with Device Flow enabled. It takes 2 minutes, instructions - docs/GITHUB_AUTH.md.</div>
        <button className="btn btn-ghost px-0 text-accent" onClick={() => void (desktop()?.openExternal('https://github.com/settings/applications/new') ?? window.open('https://github.com/settings/applications/new', '_blank', 'noopener'))}><ExternalLink size={12} /> Create an OAuth App on GitHub</button>
        <div className="flex gap-2">
          <input className="input flex-1" placeholder="Client ID (for example Ov23li...)" value={cid} onChange={(e) => setCid(e.target.value.trim())} pattern="[A-Za-z0-9._-]+" />
          <button className="btn" disabled={!/^[A-Za-z0-9._-]{8,100}$/.test(cid)} onClick={async () => {
            try {
              await api.updateSettings({ githubClientId: cid });
              onDone(await api.githubStatus());
            } catch (e) {
              toast('error', (e as Error).message);
            }
          }}>Save</button>
        </div>
      </div>
    );
  if (flow && flow.state === 'pending')
    return (
      <div className="space-y-2">
        <div>Open the GitHub page and enter the code:</div>
        <div className="flex items-center gap-2">
          <code className="rounded bg-raised px-3 py-1.5 text-lg tracking-widest text-text">{flow.userCode}</code>
          <button className="btn" onClick={() => void navigator.clipboard.writeText(flow.userCode).then(() => toast('ok', 'Code copied'))}>Copy</button>
        </div>
        <button className="btn btn-primary" onClick={() => void (desktop()?.openExternal(flow.verificationUri) ?? window.open(flow.verificationUri, '_blank', 'noopener'))}><ExternalLink size={12} /> Open {flow.verificationUri.replace(/^https:\/\//, '')}</button>
        <div className="text-faint">We are waiting for confirmation on GitHub... The code is valid until {new Date(flow.expiresAt).toLocaleTimeString()}.</div>
        <button className="btn btn-ghost px-0" onClick={async () => (await api.githubDeviceCancel(flow.id).catch(() => {}), setFlow(null))}>Cancel</button>
      </div>
    );
  return (
    <div className="space-y-2">
      {!compact && <div className="font-medium text-text">Login via GitHub</div>}
      {flow && flow.state !== 'success' && <div className="text-danger">{flow.error ?? (flow.state === 'denied' ? 'Login rejected on GitHub' : flow.state === 'expired' ? 'Code has expired' : 'Login incomplete')}</div>}
      <label className="flex items-center gap-2"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Access to private repositories (right <code>repo</code>; without him - only <code>public_repo</code>)</label>
      <button className="btn btn-primary" onClick={async () => {
        try {
          setFlow(await api.githubDeviceStart(priv));
        } catch (e) {
          toast('error', (e as Error).message);
        }
      }}><GithubMark size={13} /> {compact ? 'Add account' : 'Get login code'}</button>
      {!compact && <div className="text-faint">Push and pull requests - only after your confirmation. The token is encrypted on this PC and does not go to the model, logs or export.</div>}
    </div>
  );
}

/** Advanced, not the normal path: a fine-grained personal access token. */
function TokenFallback({ onDone }: { onDone: (s: GitHubStatus) => void }) {
  const toast = useApp((s) => s.toast);
  const [show, setShow] = useState(false);
  const [token, setToken] = useState('');
  if (!show) return <button className="mt-3 text-[11px] text-faint underline" onClick={() => setShow(true)}>Other methods (access token)</button>;
  return (
    <div className="mt-3 space-y-1 border-t border-line pt-2">
      <div className="text-faint">Fallback option if OAuth App is not available. Create a fine-grained token with only the required repositories.</div>
      <div className="flex gap-2">
        <input type="password" autoComplete="off" className="input flex-1" placeholder="github_pat_…" value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="btn" disabled={!token} onClick={async () => {
          try {
            await api.githubConnect(token.trim());
            setToken('');
            onDone(await api.githubStatus());
          } catch (e) {
            toast('error', (e as Error).message);
          }
        }}><KeyRound size={12} /> Connect</button>
      </div>
    </div>
  );
}

/** GitHub mark (lucide no longer ships brand icons). */
function GithubMark({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

/** Repositories of the signed-in account; cloning is a network action and asks first. */
function RepoList({ onCloned }: { onCloned: (p: Project) => void }) {
  const toast = useApp((s) => s.toast);
  const [repos, setRepos] = useState<Awaited<ReturnType<typeof api.githubRepos>>['repos'] | null>(null);
  const [hint, setHint] = useState<Awaited<ReturnType<typeof api.githubRepos>>['hint']>(null);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (open && !repos) api.githubRepos().then((r) => (setRepos(r.repos), setHint(r.hint))).catch((e) => toast('error', e.message));
  }, [open, repos, toast]);
  const clone = async (r: { owner: string; name: string; fullName: string }) => {
    const d = desktop();
    const parent = d ? await d.pickFolder('Where to clone the repository').catch(() => null) : await promptDialog({ title: 'Where to clone', body: 'Folder where the repository folder will be created', placeholder: 'D:\\Projects' });
    if (!parent) return;
    if (!(await confirmDialog({ title: `Clone ${r.fullName}?`, body: `Will do git clone from github.com to ${parent}. The folder will then open as a project.`, okLabel: 'Clone' }))) return;
    setBusy(r.fullName);
    try {
      const out = await api.githubClone(r.owner, r.name, parent);
      toast('ok', `Cloned: ${out.project.root}`);
      onCloned(out.project);
    } catch (e) {
      toast('error', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const shown = (repos ?? []).filter((r) => r.fullName.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="card mb-4 p-3 text-sm">
      <button className="flex w-full items-center gap-2 text-left font-medium" onClick={() => setOpen((o) => !o)}><GithubMark size={14} /> GitHub repositories<span className="flex-1" /><span className="text-xs text-faint">{open ? 'hide' : 'show'}</span></button>
      {open && (
        <div className="mt-2">
          {hint && (
            <div className="mb-2 rounded border border-warn/40 bg-warn/10 px-2 py-1.5 text-xs text-text">
              {hint.text}
              {hint.url && <button className="btn btn-ghost ml-1 px-1 py-0 text-xs" onClick={() => void (desktop()?.openExternal(hint.url!) ?? window.open(hint.url!, '_blank', 'noopener'))}><ExternalLink size={11} /> Open on GitHub</button>}
            </div>
          )}
          <div className="mb-2 flex gap-2">
            <input className="input flex-1" placeholder="Searching for a repository..." value={q} onChange={(e) => setQ(e.target.value)} />
            <button className="btn" onClick={() => setRepos(null)} title="Update list">Update</button>
          </div>
          {!repos && <div className="text-xs text-faint">Loading…</div>}
          <div className="max-h-72 space-y-1 overflow-y-auto">
            {shown.map((r) => (
              <div key={r.fullName} className="flex items-center gap-2 rounded border border-line-soft px-2 py-1.5 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-text">{r.fullName}{r.private && <span className="ml-1 text-warn">private</span>}</div>
                  {r.description && <div className="truncate text-faint">{r.description}</div>}
                </div>
                <span className="text-faint">{r.defaultBranch}</span>
                <button className="btn py-0.5" disabled={busy !== null} onClick={() => clone(r)}>{busy === r.fullName ? 'Cloning...' : 'Clone'}</button>
              </div>
            ))}
            {repos && !shown.length && <div className="text-xs text-faint">Nothing found.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Phase 77: issues of the project's GitHub remote (origin). Creating one asks for confirmation. */
function IssuesCard({ pid }: { pid: string }) {
  const toast = useApp((s) => s.toast);
  const [state, setState] = useState<'open' | 'closed' | 'all'>('open');
  const [data, setData] = useState<Awaited<ReturnType<typeof api.githubIssues>> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Awaited<ReturnType<typeof api.githubIssue>> | null>(null);
  const [form, setForm] = useState<{ title: string; body: string } | null>(null);
  const load = useCallback(() => {
    setError(null);
    api.githubIssues(pid, state).then(setData).catch((e) => (setData(null), setError((e as Error).message)));
  }, [pid, state]);
  useEffect(() => load(), [load]);
  const create = async () => {
    if (!form?.title.trim() || !data) return;
    const ok = await confirmDialog({ title: 'Create an issue on GitHub?', body: `In the repository ${data.repo.owner}/${data.repo.repo} the task “${form.title.trim()}" It will be seen by everyone who has access to the repository.`, okLabel: 'Create' });
    if (!ok) return;
    try {
      const r = await api.createGithubIssue(pid, { title: form.title.trim(), body: form.body });
      toast('ok', `Task #${r.number}created`);
      setForm(null);
      load();
    } catch (e) {
      toast('error', (e as Error).message);
    }
  };
  return (
    <div className="card p-3">
      <div className="mb-2 flex items-center gap-2">
        <div className="text-sm font-medium">GitHub Issues{data ? ` · ${data.repo.owner}/${data.repo.repo}` : ''}</div>
        <div className="flex-1" />
        <select className="input py-1 text-xs" value={state} onChange={(e) => setState(e.target.value as typeof state)} aria-label="Task status">
          <option value="open">open</option><option value="closed">closed</option><option value="all">everything</option>
        </select>
        <button className="btn text-xs" disabled={!data} onClick={() => setForm(form ? null : { title: '', body: '' })}><Plus size={12} /> New</button>
      </div>
      {error && <div className="text-xs text-faint">{error}</div>}
      {form && (
        <div className="mb-2 space-y-1.5 rounded-md border border-line p-2">
          <input className="input w-full text-sm" placeholder="Heading" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea className="input w-full text-sm" rows={4} placeholder="Description (Markdown)" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
          <button className="btn btn-primary text-xs" disabled={!form.title.trim()} onClick={create}>Create…</button>
        </div>
      )}
      <div className="max-h-80 space-y-0.5 overflow-y-auto text-[12.5px]">
        {data?.issues.map((i) => (
          <button key={i.number} className={`flex w-full items-baseline gap-2 rounded px-2 py-1 text-left hover:bg-hover ${open?.number === i.number ? 'bg-hover' : ''}`} onClick={() => (open?.number === i.number ? setOpen(null) : api.githubIssue(pid, i.number).then(setOpen).catch((e) => toast('error', (e as Error).message)))}>
            <span className={i.state === 'open' ? 'text-ok' : 'text-faint'}>#{i.number}</span>
            <span className="min-w-0 flex-1 truncate">{i.title}</span>
            {i.labels.slice(0, 2).map((l) => <span key={l} className="chip text-[10px]">{l}</span>)}
            <span className="shrink-0 text-[11px] text-faint">{i.comments ? `💬 ${i.comments}` : ''}</span>
          </button>
        ))}
        {data && !data.issues.length && <div className="px-2 text-xs text-faint">There are no tasks.</div>}
      </div>
      {open && (
        <div className="mt-2 space-y-2 rounded-md border border-line p-2 text-[12.5px]">
          <div className="flex items-center gap-2"><b className="min-w-0 flex-1 truncate">#{open.number} {open.title}</b><a className="btn text-xs" href={open.url} target="_blank" rel="noreferrer">On GitHub</a></div>
          <div className="whitespace-pre-wrap text-muted">{open.body || 'No description.'}</div>
          {open.comments.map((c) => <div key={c.id} className="border-t border-line-soft pt-1.5"><span className="text-faint">{c.author} · {c.createdAt.slice(0, 10)}</span><div className="whitespace-pre-wrap">{c.body}</div></div>)}
        </div>
      )}
    </div>
  );
}
