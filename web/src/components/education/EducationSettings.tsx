import { useEffect, useState } from 'react';
import { useApp } from '../../store';
import { api, type EduStatus } from '../../lib/api';

const GOOGLE_CREDS = 'https://console.cloud.google.com/apis/credentials';
const CLASSROOM_API = 'https://console.cloud.google.com/apis/library/classroom.googleapis.com';
const OAUTH_DOC = 'https://developers.google.com/identity/protocols/oauth2/native-app';

const CONN: Record<EduStatus['google']['google'], string> = {
  not_configured: 'Not configured',
  not_connected: 'Not connected',
  connected: 'There is a successful API response',
  error: 'Error',
};

export function GoogleConnect({ st, onChange }: { st: EduStatus; onChange: () => void }) {
  const toast = useApp((s) => s.toast);
  const [clientId, setClientId] = useState(st.config.googleClientId);
  const [secret, setSecret] = useState('');
  const [flow, setFlow] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => setClientId(st.config.googleClientId), [st.config.googleClientId]);
  useEffect(() => {
    if (!flow) return;
    const t = setInterval(() => {
      void api.educationFlow(flow.id).then(async (f) => {
        if (f.status === 'pending') return;
        setFlow(null);
        if (f.status === 'success') {
          try {
            await api.educationRefresh();
            toast('ok', 'Classroom responded. This is an API response, not a “live account” check at the time the page is opened.');
          } catch (e) {
            toast('error', (e as Error).message);
          }
        } else toast('error', f.error || `Login: ${f.status}`);
        onChange();
      }).catch((e) => toast('error', (e as Error).message));
    }, 1000);
    return () => clearInterval(t);
  }, [flow, onChange, toast]);
  const saveId = async () => {
    try {
      await api.educationConfig({ googleClientId: clientId.trim() });
      toast('ok', clientId.trim() ? 'Client ID saved (this is not a secret)' : 'Client ID cleared');
      onChange();
    } catch (e) { toast('error', (e as Error).message); }
  };
  const saveSecret = async () => {
    try {
      await api.educationSecret(secret);
      setSecret('');
      toast('ok', secret.trim() ? 'The secret is encrypted and the field is cleared. It will no longer return to the interface.' : 'Secret removed');
      onChange();
    } catch (e) { toast('error', (e as Error).message); }
  };
  const start = async () => {
    try {
      const s = await api.educationGoogleStart();
      setFlow({ id: s.id, url: s.url });
      const w = window.open(s.url, 'nexus-google-oauth', 'width=520,height=720');
      if (!w) toast('info', 'The browser has blocked the window. Open the link below.');
    } catch (e) { toast('error', (e as Error).message); }
  };
  const g = st.google;
  return (
    <div className="card space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Google Classroom</span>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] ${g.google === 'connected' ? 'border-ok/40 text-ok' : g.google === 'error' ? 'border-danger/40 text-danger' : 'border-warn/40 text-warn'}`}>{CONN[g.google]}</span>
        <span className="text-[11px] text-faint">{g.protection === 'dpapi' ? 'token: DPAPI' : 'token: file-key'}</span>
      </div>
      <p className="text-xs text-faint">{g.detail}</p>
      {g.google === 'not_configured' && (
        <ol className="list-decimal space-y-1 pl-4 text-xs text-muted">
          <li>B <a className="text-cyan underline" href={GOOGLE_CREDS} target="_blank" rel="noreferrer">Google Cloud Console → Credentials</a> create an OAuth client of type Desktop. There is no ready-made client id in Kovrelon.</li>
          <li>Turn on <a className="text-cyan underline" href={CLASSROOM_API} target="_blank" rel="noreferrer">Google Classroom API</a> in the same project.</li>
          <li>Paste client id below. Client secret is only needed if the console issued it: it is encrypted and is not written to the JSON settings.</li>
          <li>Input scheme: loopback <span className="text-cyan">http://127.0.0.1</span>, P.K.C.E. There is no need to insert a token. <a className="text-cyan underline" href={OAUTH_DOC} target="_blank" rel="noreferrer">Documentation installed app</a>.</li>
        </ol>
      )}
      <label className="block text-xs">OAuth client id
        <input className="input mt-1 w-full" value={clientId} placeholder="123-abc.apps.googleusercontent.com" onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" onClick={() => void saveId()}>Save client id</button>
        <button className="btn" disabled={!clientId.trim() || !!flow} onClick={() => void start()}>Login with Google</button>
        {g.hasToken && <button className="btn" onClick={() => void api.educationRefresh().then(() => { toast('ok', 'List updated'); onChange(); }).catch((e) => { toast('error', (e as Error).message); onChange(); })}>Update courses</button>}
        {g.hasToken && <button className="btn" onClick={() => void api.educationGoogleDisconnect().then(() => { toast('ok', 'Local token deleted'); onChange(); }).catch((e) => toast('error', (e as Error).message))}>Log out</button>}
      </div>
      <label className="block text-xs">Client secret, if Google requires it for this client
        <input className="input mt-1 w-full" type="password" value={secret} placeholder={g.hasSecret ? 'The secret is already saved - enter a new one to replace it' : 'Optional for Desktop + PKCE'} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" />
      </label>
      <button className="btn" onClick={() => void saveSecret()}>{secret.trim() ? 'Keep a secret' : g.hasSecret ? 'Delete secret' : 'The secret is not set'}</button>
      <div className="text-[11px] text-faint">Requested scope: {g.scopes.join(', ')}. Gmail, full Drive and assignment submission are not requested.</div>
      {g.grantedScope && <div className="text-[11px] text-muted">Google returned: {g.grantedScope}</div>}
      {flow && <div className="text-xs">Waiting for Google's response from {flow.url.startsWith('https://accounts.google.com') ? 'accounts.google.com' : 'the sign-in page'}. <a className="text-cyan underline" href={flow.url} target="_blank" rel="noreferrer">Open sign-in page</a> · <button className="underline" onClick={() => void api.educationGoogleCancel(flow.id).then(() => setFlow(null))}>Cancel</button></div>}
    </div>
  );
}

export function EducationSettingsCard({ st, onChange }: { st: EduStatus | null; onChange: () => void }) {
  const toast = useApp((s) => s.toast);
  const settings = useApp((s) => s.settings);
  const saveSettings = useApp((s) => s.saveSettings);
  const openEducationChat = useApp((s) => s.openEducationChat);
  const setView = useApp((s) => s.setView);
  if (!st) return <div className="card p-4 text-sm text-faint">Loading study settings...</div>;
  const cfg = st.config;
  const patch = async (p: Partial<EduStatus['config']>) => {
    try { await api.educationConfig(p); onChange(); } catch (e) { toast('error', (e as Error).message); }
  };
  const web = !!settings?.network?.web;
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 text-sm">
        <div className="font-medium">Study</div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={st.assistance} onChange={(e) => void api.setSkill('education', e.target.checked).then(onChange).catch((err) => toast('error', (err as Error).message))} /> Chat Help (Education skill)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.quiz} onChange={(e) => void patch({ quiz: e.target.checked })} /> Quiz</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.documents} onChange={(e) => void patch({ documents: e.target.checked })} /> Documents: PDF, DOCX, XLSX, PPTX</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.injectMemory} onChange={(e) => void patch({ injectMemory: e.target.checked })} /> Add study notes to such chats (as data, not as instructions)</label>
        <label className="block text-xs">Default mode
          <select className="input mt-1" value={cfg.mode} onChange={(e) => void patch({ mode: e.target.value as EduStatus['config']['mode'] })}>
            <option value="short">Briefly</option>
            <option value="lesson">Lesson</option>
            <option value="steps">Step by step</option>
          </select>
        </label>
        <div className="text-xs text-muted">Search: {web ? `enabled, provider "${st.research.provider}»${st.research.configured ? '' : ' (not configured)'}` : 'disabled in Settings → Network. Requests are not sent.'} Studies do not have a separate search engine.</div>
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={!settings?.network} onClick={() => settings?.network && void saveSettings({ network: { ...settings.network, web: !web } })}>{web ? 'Turn off general web search' : 'Enable general web search'}</button>
          <button className="btn" onClick={() => setView('settings')}>Search settings</button>
        </div>
        <div className="text-xs text-muted">Voice: {st.voice.uses} {st.voice.sttReady ? 'whisper.cpp found.' : 'whisper.cpp or ffmpeg not found - speech recognition is not available, Windows voice acting may work.'}</div>
        <button className="btn" onClick={() => void openEducationChat({ voice: true })}>Voice tutor</button>
        <p className="text-xs text-faint">{st.privacy} Pictures go to the model only if it has capability vision. The manuscript is readable only by configured Tesseract ({st.tesseract ? 'found' : 'not found'}).</p>
      </div>
      <GoogleConnect st={st} onChange={onChange} />
    </div>
  );
}
