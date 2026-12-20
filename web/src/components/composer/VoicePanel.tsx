import { useEffect, useRef, useState } from 'react';
import { Mic, Pause, Square, X } from 'lucide-react';
import { useApp } from '../../store';
import { api } from '../../lib/api';
import { speak } from './BoostMenu';

type Phase = 'ready' | 'listening' | 'recognizing' | 'processing' | 'speaking' | 'paused' | 'error';

const STOP_RE = /^(стоп|остановись|остановка|отмена|верни управление|stop|cancel)\b/i;
// Wake word of the renamed app; the old one still works so existing habits do not break.
const WAKE_RE = /(^|[\s,.!?])(kovrelon|коврелон|hey kovrelon|привет[,\s]+коврелон|nexus|нексус)(?=$|[\s,.!?])/i;

const PHASE_LABEL: Record<Phase, string> = {
  ready: 'Done',
  listening: 'I\'m listening to you',
  recognizing: 'I recognize',
  processing: 'I think',
  speaking: 'I\'m talking',
  paused: 'Pause',
  error: 'Error',
};

/**
 * Voice panel. The microphone is on only while this panel is open and the user
 * started listening (or enabled the wake word, which still only runs with the panel open).
 * Audio is sent to local whisper.cpp and is not kept.
 */
export function VoicePanel({ onClose, onInsert }: { onClose(): void; onInsert(text: string): void }) {
  const send = useApp((s) => s.send);
  const stop = useApp((s) => s.stop);
  const toast = useApp((s) => s.toast);
  const currentId = useApp((s) => s.currentId);
  const model = useApp((s) => s.current?.model);
  const busy = useApp((s) => !!s.stream && s.stream.conversationId === s.currentId);
  const voice = useApp((s) => s.settings?.voice);
  const [phase, setPhase] = useState<Phase>('ready');
  const [heard, setHeard] = useState('');
  const [level, setLevel] = useState(0);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [err, setErr] = useState('');
  const rec = useRef<{ stream: MediaStream; mr: MediaRecorder; ctx: AudioContext; raf: number; chunks: Blob[]; spoke: boolean; quietSince: number } | null>(null);
  const mode = voice?.mode ?? 'dictate';

  useEffect(() => {
    void navigator.mediaDevices?.enumerateDevices?.().then((all) => setDevices(all.filter((d) => d.kind === 'audioinput'))).catch(() => {});
  }, []);

  const shutdown = () => {
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    cancelAnimationFrame(r.raf);
    r.stream.getTracks().forEach((t) => t.stop());
    void r.ctx.close().catch(() => {});
    if (r.mr.state !== 'inactive') r.mr.stop();
  };

  useEffect(() => () => shutdown(), []);

  const finishBlob = async (blob: Blob) => {
    setPhase('recognizing');
    setLevel(0);
    try {
      const { text } = await api.voiceTranscribe(blob);
      const said = (text || '').replace(/\s+/g, ' ').trim();
      setHeard(said);
      if (!said) {
        setPhase('ready');
        toast('info', 'Speech not recognized');
        return;
      }
      if (voice?.wake && !WAKE_RE.test(said) && mode !== 'dictate') {
        setPhase('ready');
        return;
      }
      const command = said.replace(WAKE_RE, '').trim();
      if (STOP_RE.test(command || said)) {
        window.speechSynthesis?.cancel();
        stop();
        if (/верни/i.test(said) && currentId) void api.cuChatPause(currentId, 'user').catch(() => {});
        setPhase('paused');
        return;
      }
      const body = command || said;
      if (mode === 'dictate') {
        onInsert(body);
        setPhase('ready');
        return;
      }
      setPhase('processing');
      await send(body, []);
    } catch (e) {
      setErr((e as Error).message);
      setPhase('error');
    }
  };

  const start = async () => {
    if (phase === 'listening') return;
    window.speechSynthesis?.cancel();
    setErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: voice?.deviceId ? { exact: voice.deviceId } : undefined, echoCancellation: true, noiseSuppression: true },
      });
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        shutdown();
        setErr('Microphone muted');
        setPhase('error');
      });
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const an = ctx.createAnalyser();
      an.fftSize = 256;
      src.connect(an);
      const buf = new Uint8Array(an.fftSize);
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      const bag = { stream, mr, ctx, raf: 0, chunks, spoke: false, quietSince: 0 };
      rec.current = bag;
      const sens = voice?.sensitivity ?? 0.03;
      const silence = voice?.silenceMs ?? 1400;
      const maxMs = (voice?.maxSec ?? 30) * 1000;
      const t0 = Date.now();
      const tick = () => {
        if (rec.current !== bag) return;
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) {
          const x = (v - 128) / 128;
          sum += x * x;
        }
        const rms = Math.sqrt(sum / buf.length);
        setLevel(rms);
        const now = Date.now();
        if (rms >= sens) {
          bag.spoke = true;
          bag.quietSince = 0;
        } else if (bag.spoke) {
          if (!bag.quietSince) bag.quietSince = now;
          else if (now - bag.quietSince > silence) return void end();
        }
        if (now - t0 > maxMs) return void end();
        bag.raf = requestAnimationFrame(tick);
      };
      mr.start();
      bag.raf = requestAnimationFrame(tick);
      setPhase('listening');
    } catch (e) {
      setErr(`Microphone unavailable: ${(e as Error).message}`);
      setPhase('error');
    }
  };

  const end = () => {
    const r = rec.current;
    if (!r) return;
    cancelAnimationFrame(r.raf);
    rec.current = null;
    r.stream.getTracks().forEach((t) => t.stop());
    void r.ctx.close().catch(() => {});
    const blob = () => new Blob(r.chunks, { type: r.mr.mimeType || 'audio/webm' });
    if (r.mr.state === 'inactive') {
      void finishBlob(blob());
      return;
    }
    r.mr.onstop = () => void finishBlob(blob());
    r.mr.stop();
  };

  useEffect(() => {
    if (phase === 'processing' && !busy) {
      setPhase('ready');
      if (mode === 'talk') {
        const last = [...useApp.getState().messages].reverse().find((m) => m.role === 'assistant' && m.content && m.status === 'complete');
        if (last && speak(last.content, { ttsVoice: voice?.ttsVoice ?? '', rate: voice?.rate ?? 1, language: voice?.language ?? 'en' })) setPhase('speaking');
      }
    }
  }, [busy, phase, mode, voice?.language, voice?.rate, voice?.ttsVoice]);

  const bars = Array.from({ length: 18 }, (_, i) => {
    const h = phase === 'listening' ? Math.max(4, Math.min(36, level * 280 * (0.45 + ((i * 17) % 10) / 18))) : 4;
    return h;
  });

  return (
    <div className="absolute inset-x-3 bottom-full z-30 mb-2 rounded-2xl border border-line bg-[#12141c]/95 p-4 shadow-2xl backdrop-blur" role="dialog" aria-label="Kovrelon Voice">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[11px] font-semibold tracking-[0.18em] text-cyan">KOVRELON VOICE</div>
        <button className="icon-btn" onClick={() => (shutdown(), onClose())} aria-label="Close"><X size={14} /></button>
      </div>
      <div className="flex h-12 items-end justify-center gap-1" aria-hidden>
        {bars.map((h, i) => <span key={i} className="w-1.5 rounded-full bg-gradient-to-t from-accent to-cyan" style={{ height: h }} />)}
      </div>
      <div className="mt-2 text-center text-sm">{PHASE_LABEL[phase]}</div>
      <div className="mt-1 min-h-6 text-center text-sm text-muted">{heard ? `«${heard}»` : voice?.wake ? 'I’m waiting for “Kovrelon” - recording only while this panel is open' : 'Click "Microphone" and speak'}</div>
      {err && <div className="mt-1 text-center text-xs text-danger">{err}</div>}
      <div className="mt-1 text-center text-[11px] text-faint">{model || 'model not selected'} · {voice?.language === 'uk' ? 'Ukrainian' : voice?.language === 'en' ? 'English' : voice?.language === 'auto' ? 'Auto' : 'Russian'} · {mode === 'talk' ? 'conversation' : mode === 'command' ? 'team' : 'dictation'}</div>
      {devices.length > 1 && (
        <select className="input mt-2 h-8 text-xs" value={voice?.deviceId ?? ''} onChange={(e) => void api.updateSettings({ voice: { ...(voice ?? { ttsVoice: '', rate: 1, autoSpeak: false, language: 'en' }), deviceId: e.target.value } })}>
          <option value="">Default microphone</option>
          {devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
        </select>
      )}
      <div className="mt-3 flex justify-center gap-2">
        <button className="btn" onClick={() => (phase === 'listening' ? end() : void start())} disabled={phase === 'recognizing'}><Mic size={14} /> Microphone</button>
        <button className="btn" onClick={() => (window.speechSynthesis?.cancel(), phase === 'listening' ? end() : setPhase('paused'))}><Pause size={14} /> Pause</button>
        <button className="btn" onClick={() => (shutdown(), window.speechSynthesis?.cancel(), stop(), onClose())}><Square size={12} /> Complete</button>
      </div>
    </div>
  );
}
