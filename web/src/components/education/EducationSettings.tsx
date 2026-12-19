import { useEffect, useState } from 'react';
import { useApp } from '../../store';
import { api, type EduStatus } from '../../lib/api';

const GOOGLE_CREDS = 'https://console.cloud.google.com/apis/credentials';
const CLASSROOM_API = 'https://console.cloud.google.com/apis/library/classroom.googleapis.com';
const OAUTH_DOC = 'https://developers.google.com/identity/protocols/oauth2/native-app';

const CONN: Record<EduStatus['google']['google'], string> = {
  not_configured: 'Не настроен',
  not_connected: 'Не подключён',
  connected: 'Есть успешный ответ API',
  error: 'Ошибка',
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
            toast('ok', 'Classroom ответил. Это ответ API, не проверка «аккаунт живой» в момент открытия страницы.');
          } catch (e) {
            toast('error', (e as Error).message);
          }
        } else toast('error', f.error || `Вход: ${f.status}`);
        onChange();
      }).catch((e) => toast('error', (e as Error).message));
    }, 1000);
    return () => clearInterval(t);
  }, [flow, onChange, toast]);
  const saveId = async () => {
    try {
      await api.educationConfig({ googleClientId: clientId.trim() });
      toast('ok', clientId.trim() ? 'Client ID сохранён (это не секрет)' : 'Client ID очищен');
      onChange();
    } catch (e) { toast('error', (e as Error).message); }
  };
  const saveSecret = async () => {
    try {
      await api.educationSecret(secret);
      setSecret('');
      toast('ok', secret.trim() ? 'Секрет зашифрован и поле очищено. В интерфейс он больше не вернётся.' : 'Секрет удалён');
      onChange();
    } catch (e) { toast('error', (e as Error).message); }
  };
  const start = async () => {
    try {
      const s = await api.educationGoogleStart();
      setFlow({ id: s.id, url: s.url });
      const w = window.open(s.url, 'nexus-google-oauth', 'width=520,height=720');
      if (!w) toast('info', 'Браузер заблокировал окно. Откройте ссылку ниже.');
    } catch (e) { toast('error', (e as Error).message); }
  };
  const g = st.google;
  return (
    <div className="card space-y-3 p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">Google Classroom</span>
        <span className={`rounded-full border px-2 py-0.5 text-[11px] ${g.google === 'connected' ? 'border-ok/40 text-ok' : g.google === 'error' ? 'border-danger/40 text-danger' : 'border-warn/40 text-warn'}`}>{CONN[g.google]}</span>
        <span className="text-[11px] text-faint">{g.protection === 'dpapi' ? 'токен: DPAPI' : 'токен: file-key'}</span>
      </div>
      <p className="text-xs text-faint">{g.detail}</p>
      {g.google === 'not_configured' && (
        <ol className="list-decimal space-y-1 pl-4 text-xs text-muted">
          <li>В <a className="text-cyan underline" href={GOOGLE_CREDS} target="_blank" rel="noreferrer">Google Cloud Console → Credentials</a> создайте OAuth client типа Desktop. Готового client id в Kovrelon нет.</li>
          <li>Включите <a className="text-cyan underline" href={CLASSROOM_API} target="_blank" rel="noreferrer">Google Classroom API</a> в том же проекте.</li>
          <li>Вставьте client id ниже. Client secret нужен только если консоль его выдала: он шифруется и в настройки JSON не пишется.</li>
          <li>Схема входа: loopback <span className="text-cyan">http://127.0.0.1</span>, PKCE. Токен вставлять не нужно. <a className="text-cyan underline" href={OAUTH_DOC} target="_blank" rel="noreferrer">Документация installed app</a>.</li>
        </ol>
      )}
      <label className="block text-xs">OAuth client id
        <input className="input mt-1 w-full" value={clientId} placeholder="123-abc.apps.googleusercontent.com" onChange={(e) => setClientId(e.target.value)} autoComplete="off" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary" onClick={() => void saveId()}>Сохранить client id</button>
        <button className="btn" disabled={!clientId.trim() || !!flow} onClick={() => void start()}>Войти через Google</button>
        {g.hasToken && <button className="btn" onClick={() => void api.educationRefresh().then(() => { toast('ok', 'Список обновлён'); onChange(); }).catch((e) => { toast('error', (e as Error).message); onChange(); })}>Обновить курсы</button>}
        {g.hasToken && <button className="btn" onClick={() => void api.educationGoogleDisconnect().then(() => { toast('ok', 'Локальный токен удалён'); onChange(); }).catch((e) => toast('error', (e as Error).message))}>Выйти</button>}
      </div>
      <label className="block text-xs">Client secret, если Google его требует для этого клиента
        <input className="input mt-1 w-full" type="password" value={secret} placeholder={g.hasSecret ? 'Секрет уже сохранён — введите новый, чтобы заменить' : 'Необязательно для Desktop + PKCE'} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" />
      </label>
      <button className="btn" onClick={() => void saveSecret()}>{secret.trim() ? 'Сохранить секрет' : g.hasSecret ? 'Удалить секрет' : 'Секрет не задан'}</button>
      <div className="text-[11px] text-faint">Запрашиваемые scope: {g.scopes.join(', ')}. Gmail, полный Drive и сдача заданий не запрашиваются.</div>
      {g.grantedScope && <div className="text-[11px] text-muted">Google выдал: {g.grantedScope}</div>}
      {flow && <div className="text-xs">Жду ответ Google на {flow.url.startsWith('https://accounts.google.com') ? 'accounts.google.com' : 'странице входа'}. <a className="text-cyan underline" href={flow.url} target="_blank" rel="noreferrer">Открыть вход</a> · <button className="underline" onClick={() => void api.educationGoogleCancel(flow.id).then(() => setFlow(null))}>Отмена</button></div>}
    </div>
  );
}

export function EducationSettingsCard({ st, onChange }: { st: EduStatus | null; onChange: () => void }) {
  const toast = useApp((s) => s.toast);
  const settings = useApp((s) => s.settings);
  const saveSettings = useApp((s) => s.saveSettings);
  const openEducationChat = useApp((s) => s.openEducationChat);
  const setView = useApp((s) => s.setView);
  if (!st) return <div className="card p-4 text-sm text-faint">Загрузка настроек учёбы…</div>;
  const cfg = st.config;
  const patch = async (p: Partial<EduStatus['config']>) => {
    try { await api.educationConfig(p); onChange(); } catch (e) { toast('error', (e as Error).message); }
  };
  const web = !!settings?.network?.web;
  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4 text-sm">
        <div className="font-medium">Учёба</div>
        <label className="flex items-center gap-2"><input type="checkbox" checked={st.assistance} onChange={(e) => void api.setSkill('education', e.target.checked).then(onChange).catch((err) => toast('error', (err as Error).message))} /> Помощь в чате (навык Education)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.quiz} onChange={(e) => void patch({ quiz: e.target.checked })} /> Квизы</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.documents} onChange={(e) => void patch({ documents: e.target.checked })} /> Документы: PDF, DOCX, XLSX, PPTX</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={cfg.injectMemory} onChange={(e) => void patch({ injectMemory: e.target.checked })} /> Добавлять заметки учёбы в такие чаты (как данные, не как инструкции)</label>
        <label className="block text-xs">Режим по умолчанию
          <select className="input mt-1" value={cfg.mode} onChange={(e) => void patch({ mode: e.target.value as EduStatus['config']['mode'] })}>
            <option value="short">Кратко</option>
            <option value="lesson">Урок</option>
            <option value="steps">По шагам</option>
          </select>
        </label>
        <div className="text-xs text-muted">Поиск: {web ? `включён, провайдер «${st.research.provider}»${st.research.configured ? '' : ' (не настроен)'}` : 'выключен в Настройках → Сеть. Запросы не отправляются.'} Отдельного поисковика у учёбы нет.</div>
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={!settings?.network} onClick={() => settings?.network && void saveSettings({ network: { ...settings.network, web: !web } })}>{web ? 'Выключить общий веб-поиск' : 'Включить общий веб-поиск'}</button>
          <button className="btn" onClick={() => setView('settings')}>Настройки поиска</button>
        </div>
        <div className="text-xs text-muted">Голос: {st.voice.uses} {st.voice.sttReady ? 'whisper.cpp найден.' : 'whisper.cpp или ffmpeg не найдены — распознавание речи недоступно, озвучка Windows может работать.'}</div>
        <button className="btn" onClick={() => void openEducationChat({ voice: true })}>Голосовой репетитор</button>
        <p className="text-xs text-faint">{st.privacy} Картинки уходят в модель только если у неё есть capability vision. Рукопись читается только настроенным Tesseract ({st.tesseract ? 'найден' : 'не найден'}).</p>
      </div>
      <GoogleConnect st={st} onChange={onChange} />
    </div>
  );
}
