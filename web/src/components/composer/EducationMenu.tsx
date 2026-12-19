import { GraduationCap, ArrowUpRight } from 'lucide-react';
import { Popover, MenuItem } from './Popover';
import { useApp } from '../../store';
import type { ConvOptions } from '../../lib/api';

const MODES: { id: NonNullable<ConvOptions['educationMode']>; label: string }[] = [
  { id: 'short', label: 'кратко' },
  { id: 'lesson', label: 'урок' },
  { id: 'steps', label: 'шаги' },
];

/** Per-chat education helper. The global skill switch still lives on Skills. */
export function EducationMenu() {
  const current = useApp((s) => s.current);
  const update = useApp((s) => s.updateConversation);
  const setView = useApp((s) => s.setView);
  if (!current) return null;
  const on = current.options.education !== false;
  const mode = current.options.educationMode ?? 'short';
  const set = (p: Partial<ConvOptions>) => void update(current.id, { options: { ...current.options, ...p } });
  return <Popover width={246} title="Учёба и тесты" label="Учёба и тесты"
    trigger={<><GraduationCap size={16} className={on?'text-cyan':''}/><span className="hidden xl:inline">Учёба</span></>}>
    {close=><div role="menu">
      <div className="pop-head">Учёба в этом чате</div>
      <MenuItem active={!on} onClick={()=>{set({education:false});close()}}>Выключить</MenuItem>
      {MODES.map(m=><MenuItem key={m.id} active={on&&mode===m.id} onClick={()=>{set({education:true,educationMode:m.id});close()}}>
        {m.id==='short'?'Краткий ответ':m.id==='lesson'?'Урок с примерами':'Пошаговый разбор'}
      </MenuItem>)}
      <button className="btn mt-2 w-full" onClick={()=>{close();setView('education')}}>Открыть тесты <ArrowUpRight size={14}/></button>
    </div>}
  </Popover>;
}
