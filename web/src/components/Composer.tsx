import { routeStudy } from './StudioTools';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Paperclip, Square, X, AlertTriangle, ImagePlus, Code2, SendHorizontal } from 'lucide-react';
import { useApp, selectCurrentModel } from '../store';
import { api, uploadUrl, type Attachment } from '../lib/api';
import { ACCEPTED, normalizeImage } from '../lib/image';
import { useT } from '../lib/i18n';
import { bytes } from '../lib/format';
import { ImageViewer } from './ImageViewer';
import { DocChip, DocViewer } from './DocViewer';
import { useModelPlan } from './ReasoningControls';
import { ToolsChip, useToolPolicy } from './ToolsChip';
import { ModeMenu } from './composer/ModeMenu';
import { ModelMenu } from './composer/ModelMenu';
import { ReasoningMenu } from './composer/ReasoningMenu';
import { ModelSettings } from './composer/ModelSettings';
import { ContextRing } from './composer/ContextRing';
import { WorkspaceMenu } from './composer/WorkspaceMenu';
import { BoostMenu, PromptMenu, VoiceButton } from './composer/BoostMenu';
import { VoicePanel } from './composer/VoicePanel';
import { WebMenu } from './composer/WebMenu';
import { ComputerMenu } from './composer/ComputerMenu';
import { EducationMenu } from './composer/EducationMenu';
import { ModeChips } from './composer/ModeChips';

const DOC_ACCEPT = '.pdf,.docx,.pptx,.txt,.md,.csv,.tsv,.json,.yaml,.yml,.log,.ini,.toml,.xml,.c,.h,.cpp,.cc,.hpp,.cs,.py,.js,.ts,.tsx,.jsx,.html,.css,.rs,.go,.java,.lua,.hlsl,.hlsli,.fx,.glsl,.vert,.frag,.comp,.shader,.sh,.ps1,.bat,.cmd,.cmake,.sql';
const MAX_DOCS = 8;

const MAX_IMAGES = 8;

export function Composer() {
  const t = useT();
  const send = useApp((s) => s.send);
  const stop = useApp((s) => s.stop);
  const toast = useApp((s) => s.toast);
  const currentId = useApp((s) => s.currentId);
  const busy = useApp((s) => s.splitting || (!!s.stream && s.stream.conversationId === s.currentId));
  const model = useApp(selectCurrentModel);
  const [text, setText] = useState('');
  const [voiceOpen, setVoiceOpen] = useState(false);
  // Prompt library «В новый чат» (Phase 108) inserts a template here.
  useEffect(() => {
    const h = (e: Event) => { setText(String((e as CustomEvent).detail ?? '')); ta.current?.focus(); };
    window.addEventListener('nexus:insert', h);
    return () => window.removeEventListener('nexus:insert', h);
  }, []);
  const pendingInsert = useApp((s) => s.pendingInsert);
  const pendingVoice = useApp((s) => s.pendingVoice);
  useEffect(() => {
    if (!pendingInsert) return;
    setText((t) => (t.trim() ? `${t}\n\n${pendingInsert}` : pendingInsert));
    useApp.setState({ pendingInsert: null });
  }, [pendingInsert]);
  useEffect(() => {
    if (!pendingVoice) return;
    setVoiceOpen(true);
    useApp.setState({ pendingVoice: false });
  }, [pendingVoice]);
  const [atts, setAtts] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(0);
  const [drag, setDrag] = useState(false);
  const [preview, setPreview] = useState<Attachment | null>(null);
  const [docView, setDocView] = useState<Attachment | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLInputElement>(null);
  const hasVision = !!model?.profile?.capabilities.includes('vision');
  const current = useApp((s) => s.current);
  const updateConversation = useApp((s) => s.updateConversation);
  const plan = useModelPlan(current?.model, current?.options.num_ctx);
  const policy = useToolPolicy();

  useEffect(() => {
    if (!ta.current) return;
    ta.current.style.height = 'auto';
    ta.current.style.height = Math.min(Math.round(window.innerHeight * 0.4), ta.current.scrollHeight) + 'px';
  }, [text]);
  useEffect(() => {
    ta.current?.focus();
  }, [currentId]);

  const addFiles = useCallback(
    async (files: File[] | Blob[], names?: string[]) => {
      const imgs = files.filter((f) => ACCEPTED.includes(f.type));
      // Anything that is not an image goes through document extraction (PDF, DOCX, code, logs…).
      const docs = files.filter((f) => !ACCEPTED.includes(f.type)) as File[];
      const docRoom = MAX_DOCS - atts.filter((a) => a.kind === 'document').length;
      for (const f of docs.slice(0, docRoom)) {
        setUploading((n) => n + 1);
        try {
          const a = await api.uploadDocument(f, f.name || 'document.txt');
          setAtts((p) => [...p, a]);
          for (const w of a.meta?.warnings ?? []) toast('info', `${a.originalName}: ${w}`);
        } catch (e) {
          toast('error', `${f.name}: ${(e as Error).message}`);
        } finally {
          setUploading((n) => n - 1);
        }
      }
      if (docs.length > docRoom) toast('info', `Максимум ${MAX_DOCS} документов в сообщении`);
      if (!imgs.length) return;
      const room = MAX_IMAGES - atts.filter((a) => a.kind === 'image').length;
      if (imgs.length > room) toast('info', `Максимум ${MAX_IMAGES} изображений в сообщении`);
      for (const [i, f] of imgs.slice(0, room).entries()) {
        setUploading((n) => n + 1);
        try {
          const name = names?.[i] ?? (f as File).name ?? `pasted-${Date.now()}.png`;
          const n = await normalizeImage(f, name);
          const a = await api.upload(n.blob, n.name, n.originalMime);
          setAtts((p) => [...p, a]);
        } catch (e) {
          toast('error', (e as Error).message);
        } finally {
          setUploading((n) => n - 1);
        }
      }
    },
    [atts.length, toast],
  );

  const remove = (a: Attachment) => {
    setAtts((p) => p.filter((x) => x.id !== a.id));
    api.deleteUpload(a.id).catch(() => {});
  };

  const [routing, setRouting] = useState(false);
  const submit = async () => {
    if (busy || uploading || routing) return;
    if (!text.trim() && !atts.length) return;
    if (!atts.length) {
      setRouting(true);
      try {
        if (await routeStudy(text)) {setText('');return;}
      } catch(e) {toast('error',(e as Error).message);return;}
      finally {setRouting(false);}
    }
    if (!model) return toast('error', t('chat.noModel'));
    if (atts.some((a) => a.kind === 'image') && !hasVision) return toast('error', t('chat.noVision'));
    const content = text;
    const ids = atts.map((a) => a.id);
    setText('');
    setAtts([]);
    try {
      await send(content, ids);
    } catch (e) {
      setText(content);
      toast('error', (e as Error).message);
    }
  };

  return (
    <div
      className="studio-composer relative mx-auto w-full max-w-[964px] px-3 pb-3 sm:px-4"
      onDragOver={(e) => (e.preventDefault(), setDrag(true))}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        addFiles([...e.dataTransfer.files]);
      }}
    >
      {voiceOpen && <VoicePanel onClose={() => setVoiceOpen(false)} onInsert={(v) => (setText((t) => (t.trim() ? `${t} ${v}` : v)), ta.current?.focus())} />}
      {drag && <div className="absolute inset-x-4 inset-y-0 z-10 grid place-items-center rounded-xl border-2 border-dashed border-accent bg-accent/10 text-sm">{t('chat.dropHere')}</div>}
      <div className="composer-box rounded-2xl border bg-panel/85 shadow-[0_14px_40px_-18px_rgb(0_0_0/0.7)] backdrop-blur transition-colors" style={{ borderColor: 'color-mix(in srgb, var(--accent) 30%, var(--line))' }}>
        {(atts.length > 0 || uploading > 0) && (
          <div className="flex flex-wrap gap-2 border-b border-line-soft p-2">
            {atts.map((a) =>
              a.kind === 'document' ? (
                <DocChip key={a.id} att={a} onOpen={() => setDocView(a)} onRemove={() => remove(a)} />
              ) : (
              <div key={a.id} className="group relative">
                <button onClick={() => setPreview(a)} className="block overflow-hidden rounded-md border border-line" title={`${a.originalName} · ${a.width}×${a.height} · ${bytes(a.size)}`}>
                  <img src={uploadUrl(a.id)} alt={a.originalName ?? ''} className="h-16 w-16 object-cover" />
                </button>
                <button onClick={() => remove(a)} className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-raised text-muted shadow hover:text-danger" aria-label="remove"><X size={12} /></button>
              </div>
              ),
            )}
            {uploading > 0 && <div className="grid h-16 w-16 animate-pulse place-items-center rounded-md border border-line text-xs text-faint">…</div>}
            {atts.some((a) => a.kind === 'image') && !hasVision && (
              <div className="flex items-center gap-1 self-center text-xs text-warn"><AlertTriangle size={13} /> {t('chat.noVision')}</div>
            )}
          </div>
        )}
        <div className="studio-mode-line">
          <ModeChips />
          <div className="flex-1" />
          <ModeMenu policy={policy.effective} />
        </div>
        <div className="studio-entry flex items-end gap-1.5 px-2.5 pt-2">
          <textarea
            ref={ta}
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const files = [...e.clipboardData.items].filter((i) => i.kind === 'file').map((i) => i.getAsFile()).filter(Boolean) as File[];
              if (files.length) (e.preventDefault(), addFiles(files));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), submit());
            }}
            placeholder={t('chat.placeholder')}
            aria-label={t('chat.placeholder')}
            className="block min-w-0 flex-1 resize-none self-center bg-transparent px-2 py-2 text-[14.5px] leading-relaxed outline-none placeholder:text-faint"
          />
          <div className="flex shrink-0 items-center gap-1 pb-1">
            <input ref={fileRef} type="file" accept={[...ACCEPTED, DOC_ACCEPT].join(',')} multiple hidden onChange={(e) => (addFiles([...(e.target.files ?? [])]), (e.target.value = ''))} />
            <input ref={imgRef} type="file" accept={ACCEPTED.join(',')} multiple hidden onChange={(e) => (addFiles([...(e.target.files ?? [])]), (e.target.value = ''))} />
            <button type="button" className="cmp-chip h-9 w-9 justify-center" style={{ borderColor: 'var(--line)' }} title={`Приложить файлы: изображения${hasVision ? '' : ' (нужна vision-модель)'}, PDF, DOCX, код, логи, CSV. Можно перетащить или вставить из буфера.`} onClick={() => fileRef.current?.click()} aria-label={t('chat.attach')}><Paperclip size={16} /></button>
            <button type="button" className="cmp-chip h-9 w-9 justify-center" style={{ borderColor: 'var(--line)' }} title={hasVision ? 'Приложить изображение' : 'Приложить изображение (у текущей модели нет vision)'} onClick={() => imgRef.current?.click()} aria-label="Приложить изображение"><ImagePlus size={16} /></button>
            <button type="button" className="cmp-chip h-9 w-9 justify-center" style={{ borderColor: 'var(--line)' }} title="Вставить блок кода" aria-label="Вставить блок кода" onClick={() => { setText((t) => `${t}${t && !t.endsWith('\n') ? '\n' : ''}\`\`\`\n\n\`\`\``); setTimeout(() => { const el = ta.current; if (el) { el.focus(); const p = el.value.length - 4; el.setSelectionRange(p, p); } }, 0); }}><Code2 size={16} /></button>
            {busy ? (
              <button className="grid h-9 w-9 place-items-center rounded-xl bg-text text-bg transition-transform hover:scale-105" onClick={stop} title={`${t('chat.stop')} (Esc)`} aria-label={t('chat.stop')}><Square size={13} className="fill-current" /></button>
            ) : (
              <button className="studio-send grid h-9 w-9 place-items-center rounded-xl text-white shadow-[0_6px_20px_-6px] shadow-accent transition-transform enabled:hover:scale-105 disabled:opacity-40 disabled:shadow-none" style={{ background: 'linear-gradient(145deg, var(--accent-strong), var(--accent))' }} onClick={submit} disabled={(!text.trim() && !atts.length) || uploading > 0 || routing} title={model ? `${t('chat.send')} (Enter, Shift+Enter — новая строка)` : t('chat.noModel')} aria-label={t('chat.send')}><SendHorizontal size={16} strokeWidth={2.2} /></button>
            )}
          </div>
        </div>
        <div className="studio-options mx-2.5 mt-1 flex flex-wrap items-center gap-0.5 border-t border-line-soft py-1.5">
          <ModelMenu />
          {current && model && (
            <ReasoningMenu value={current.options.reasoning} plan={plan} onChange={(v) => updateConversation(current.id, { options: { ...current.options, reasoning: v, think: undefined } })} />
          )}
          <ToolsChip />
          <WebMenu draft={text} />
          <EducationMenu />
          <ComputerMenu />
          <WorkspaceMenu />
          <BoostMenu />
          <div className="min-w-2 flex-1" />
          <PromptMenu onInsert={(p) => (setText((t) => (t.trim() ? `${t}\n\n${p}` : p)), ta.current?.focus())} />
          <VoiceButton onOpen={() => setVoiceOpen(true)} onText={(v) => (setText((t) => (t.trim() ? `${t} ${v}` : v)), ta.current?.focus())} />
          {current && <ModelSettings plan={plan} />}
          <ContextRing />
        </div>
      </div>
      {docView && <DocViewer att={docView} onClose={() => setDocView(null)} />}
      {preview && (
        <ImageViewer
          src={uploadUrl(preview.id)}
          name={preview.originalName ?? undefined}
          meta={`${preview.width}×${preview.height} · ${bytes(preview.size)}${preview.originalMime && preview.originalMime !== preview.mime ? ` · исходно ${preview.originalMime} → PNG` : ''}`}
          onClose={() => setPreview(null)}
          onCrop={(blob) => addFiles([blob], [`crop-${preview.originalName ?? 'image'}`.replace(/\.(jpe?g|png|webp|bmp|gif)$/i, '') + '.png'])}
        />
      )}
    </div>
  );
}
