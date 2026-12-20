import { NativePanel } from '../components/StudioTools';
import { useEffect, useState } from 'react';
import { History, Trash2 } from 'lucide-react';
import { useApp } from '../store';
import { api, type CuChatStatus } from '../lib/api';
import { ComputerSettings } from '../components/computer/ComputerSettings';

/** Phase 127: Computer Use section — mode, applications, limits, capture settings and the action history. */
export default function ComputerHistory() {
  const conversations = useApp((s) => s.conversations);
  const openConversation = useApp((s) => s.openConversation);
  const [st, setSt] = useState<CuChatStatus | null>(null);
  const load = () =>
    api
      .cuStatus()
      .then((r) => setSt(r.chat ?? null))
      .catch(() => setSt(null));
  useEffect(() => void load(), []);
  const chats = (st?.chats ?? []).filter((c) => c.history.length || c.windows.length);
  return (
    <div className="min-w-0 flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="cu-head">
          <History size={22} />
          <h1>
            Action history <small>Computer Use</small>
          </h1>
        </div>
        <details className="surface p-4">
          <summary className="cursor-pointer">System and application access</summary>
          <NativePanel kind="computer" />
          <div className="surface p-5">
            <ComputerSettings />
          </div>
        </details>
        <div className="surface p-5">
          <div className="mb-3 flex items-center gap-2 text-[15px] font-semibold">
            <History size={16} className="text-muted" /> Action history
            <div className="flex-1" />
            <button className="btn h-8 text-xs" onClick={async () => setSt(await api.cuChatHistoryClear())}>
              <Trash2 size={12} /> Clear
            </button>
            <button className="btn h-8 text-xs" onClick={async () => setSt(await api.cuRevoke())}>
              Revoke all permissions
            </button>
          </div>
          <p className="mb-3 text-[12px] text-faint">
            This shows the last 40 chat actions before the restart. Clearing hides the history of that session. Technical magazine
            and chat messages are stored separately.
          </p>
          {chats.length === 0 && <div className="text-[13px] text-faint">So far, the AI hasn't done anything on the computer.</div>}
          {chats.map((c) => (
            <div key={c.conversationId} className="mb-3">
              <button
                className="mb-1 text-[13px] font-medium hover:underline"
                onClick={() => void openConversation(c.conversationId)}
              >
                {conversations.find((x) => x.id === c.conversationId)?.title ?? 'Chat'}
              </button>
              <span className="ml-2 text-[12px] text-faint">
                {c.windows.length ? `access: ${c.windows.join(', ')}` : 'access revoked'}
                {c.metrics.snapshots
                  ? ` · pictures ${c.metrics.snapshots}, average ${Math.round(c.metrics.captureMsTotal / c.metrics.snapshots)} ms`
                  : ''}
              </span>
              <table className="w-full text-[12px]">
                <tbody>
                  {c.history
                    .slice(-40)
                    .reverse()
                    .map((h, i) => (
                      <tr key={`${h.t}${i}`} className="border-t border-line-soft">
                        <td className="w-20 py-1 text-faint">{new Date(h.t).toLocaleTimeString()}</td>
                        <td className="py-1">{h.label}</td>
                        <td className="py-1 text-muted">{h.window ?? ''}</td>
                        <td
                          className={`py-1 ${h.verdict === 'changed' ? 'text-ok' : h.verdict === 'blocked' || h.verdict === 'failed' ? 'text-danger' : h.verdict === 'unchanged' || h.verdict === 'closed' ? 'text-warn' : 'text-faint'}`}
                        >
                          {h.verdict}
                        </td>
                        <td className="max-w-[260px] truncate py-1 text-faint" title={h.detail}>
                          {h.detail}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
