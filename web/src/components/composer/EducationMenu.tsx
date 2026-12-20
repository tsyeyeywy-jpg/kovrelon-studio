import { GraduationCap, ArrowUpRight } from 'lucide-react';
import { Popover, MenuItem } from './Popover';
import { useApp } from '../../store';
import type { ConvOptions } from '../../lib/api';

const MODES: { id: NonNullable<ConvOptions['educationMode']>; label: string }[] = [
  { id: 'short', label: 'briefly' },
  { id: 'lesson', label: 'lesson' },
  { id: 'steps', label: 'steps' },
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
  return <Popover width={246} title="Study and tests" label="Study and tests"
    trigger={<><GraduationCap size={16} className={on?'text-cyan':''}/><span className="hidden xl:inline">Study</span></>}>
    {close=><div role="menu">
      <div className="pop-head">Study in this chat</div>
      <MenuItem active={!on} onClick={()=>{set({education:false});close()}}>Turn off</MenuItem>
      {MODES.map(m=><MenuItem key={m.id} active={on&&mode===m.id} onClick={()=>{set({education:true,educationMode:m.id});close()}}>
        {m.id==='short'?'Short answer':m.id==='lesson'?'Lesson with examples':'Step by step analysis'}
      </MenuItem>)}
      <button className="btn mt-2 w-full" onClick={()=>{close();setView('education')}}>Open tests <ArrowUpRight size={14}/></button>
    </div>}
  </Popover>;
}
