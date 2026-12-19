import { Eye, Hand, MousePointerClick, Monitor, Settings2 } from 'lucide-react';
import { useApp } from '../../store';
import { CU_MODES, useCuSettings, AppPicker } from '../computer/ComputerSettings';
import { MenuItem, Popover } from './Popover';

const ICON = { off: Monitor, observe: Eye, assist: Hand, task: MousePointerClick } as const;

/** Phase 114: Computer Use control in the composer — mode, approved applications, settings. */
export function ComputerMenu() {
  const { mode, setMode } = useCuSettings();
  const setView = useApp((s) => s.setView);
  const I = ICON[mode];
  const on = mode !== 'off';
  return (
    <Popover
      title={`Computer Use: ${CU_MODES.find((m) => m.id === mode)?.title}`}
      label="Computer Use"
      width={380}
      trigger={<><I size={15} className={on ? 'text-cyan' : ''} />{!on && <span className="hidden xl:inline">Computer Use</span>}{on && <span className="hidden text-[11.5px] 2xl:inline">{mode === 'observe' ? 'Наблюдение' : mode === 'assist' ? 'Помощь' : 'Задача'}</span>}</>}
    >
      {(close) => (
        <div>
          <div className="pop-head">Computer Use</div>
          {CU_MODES.map((m) => (
            <MenuItem key={m.id} active={mode === m.id} onClick={() => void setMode(m.id)}>
              <m.icon size={15} className="mt-0.5 shrink-0 text-muted" />
              <span><span className="block text-[13px]">{m.title}</span><span className="text-[11.5px] text-faint">{m.text}</span></span>
            </MenuItem>
          ))}
          {on && (
            <div className="mt-1 border-t border-line-soft px-2.5 pb-1 pt-2">
              <div className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-faint">Разрешённые приложения</div>
              <AppPicker />
            </div>
          )}
          <div className="mt-1 border-t border-line-soft px-1.5 pt-1.5">
            <button className="btn btn-ghost h-7 text-xs" onClick={() => (setView('computer'), close())}><Settings2 size={12} /> Лимиты, снимки, история</button>
          </div>
        </div>
      )}
    </Popover>
  );
}
