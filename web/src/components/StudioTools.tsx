import { useEffect, useState } from 'react';
import { ArrowUpRight, Check, X, FileUp, FlaskConical, Link2, MousePointerClick, Plus, Search, type LucideIcon } from 'lucide-react';
import { desktop } from '../lib/desktop';
import { useApp } from '../store';
import { confirmDialog, promptDialog } from './Dialogs';

export function Cover({icon:Icon,title,description}:{icon:LucideIcon;title:string;description:string}) {
  return <div className="studio-cover mb-5"><Icon/><div><h1>{title}</h1><p>{description}</p></div></div>;
}
function useNative() {
  const [ready,set]=useState(false);
  useEffect(()=>{desktop()?.nativeTool?.('available').then(set).catch(()=>set(false));},[]);
  return ready;
}
type Site = [string,string];
const SITES: Site[] = [['На Урок','https://naurok.com.ua/test/join'],['Всеосвіта','https://vseosvita.ua/go'],['Classroom','https://classroom.google.com/'],['Google Forms','https://forms.google.com/']];
function favorites():Site[] {
  try {
    const saved=JSON.parse(localStorage.getItem('kovrelon.test-sites') ?? '[]');
    return Array.isArray(saved)?saved.filter(v=>Array.isArray(v)&&v.length===2&&v.every(t=>typeof t==='string')):[];
  } catch {return [];}
}
export function siteUrl(value:string) {
  const t=value.trim();
  if(!t||/[\s\\]/.test(t)||t.length>2000||/^[a-z]+:(?!\/\/)/i.test(t)) throw Error('Вставьте одну ссылку HTTPS');
  const u=new URL(t.includes('://')?t:'https://'+t);
  if(u.protocol!=='https:'||!u.hostname.includes('.')||u.username||u.password)throw Error('Нужна ссылка HTTPS без логина и пароля');
  return u.href;
}
async function openSite(url:string) {
  const href=siteUrl(url);
  const d=desktop();
  if(d){if(!await d.openExternal(href))throw Error('Windows не открыла ссылку');}
  else window.open(href,'_blank','noopener,noreferrer');
}

export async function routeStudy(text:string) {
  const t=text.trim();
  const command=/^(?:(?:пожалуйста|будь ласка|please)[, ]+)?(?:открой|запусти|зайди|перейди|відкрий|open|найди|знайди|search|прогони|run)\s+/iu;
  if(!command.test(t)||t.length>4096)return false;
  const s=useApp.getState();
  const d=desktop();
  const label=t.replace(command,'').toLowerCase();
  const favorite=favorites().find(([name])=>[label,label.replace(/^(?:тест\s+)?(?:на\s+)?/i,'')].includes(name.toLowerCase()));
  const parsed=favorite?{url:favorite[1]}:await d?.nativeTool?.('resolve',t);
  if(!parsed)return false;
  if(parsed.message){s.toast('info',parsed.message);return true}
  if(parsed.file && !/(?:тест|квиз|quiz)/i.test(t))return false;
  if(parsed.page==='projects' && s.current?.projectId)return false;
  if(parsed.page){s.setView(parsed.page);return true}
  if(!parsed.url||!/(?:тест|квиз|на\s*урок|все\s*осв|naurok|vseosvita|quiz|forms\.gle|forms\.google|classroom)/i.test(t) && !favorite)return false;
  if (/(?:затем|потом|и\s+(?:введи|нажми|прочитай|прокрути|покажи|найди|проверь))/i.test(t))return false;
  if(s.current?.mode==='plan'||s.current?.mode==='review')return false;
  const url=siteUrl(parsed.url);
  if(await confirmDialog({title:'Открыть в браузере?',body:url,okLabel:'Открыть'}))await openSite(url);
  return true;
}

export function OnlineTests(){
  const [items,setItems]=useState(favorites);
  const [value,setValue]=useState('');
  const toast=useApp(s=>s.toast);
  const visit=(url:string)=>void openSite(url).catch(e=>toast('error',e.message));
  const update=(list:Site[])=>{localStorage.setItem('kovrelon.test-sites',JSON.stringify(list));setItems(list)};
  const save=async()=>{
    try{
      const url=siteUrl(value);
      const name=(await promptDialog({title:'Добавить площадку',body:'Название для команды «Открой …»',defaultValue:new URL(url).hostname}))?.trim();
      if(name)update([...items.filter(([n])=>n!==name),[name,url]]);
    }catch(e){toast('error',(e as Error).message)}
  };
  return <section className="card space-y-3 p-5">
    <h2 className="flex items-center gap-2 font-semibold"><Link2 size={17} className="text-accent"/>Онлайн-тесты</h2>
    <div className="flex flex-wrap gap-2">{SITES.map(([name,url])=><button key={name} className="btn" onClick={()=>visit(url)}>{name}<ArrowUpRight size={14}/></button>)}
    {items.map(([name,url],i)=><span key={name} className="inline-flex items-center rounded-xl border border-line"><button className="btn border-none" onClick={()=>visit(url)}>{name}</button><button aria-label={`Убрать ${name}`} className="icon-btn" onClick={()=>update(items.filter((_,n)=>i!==n))}><X size={14}/></button></span>)}</div>
    <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();visit(value)}}>
      <input className="input min-w-44 flex-1" aria-label="Ссылка на тест" value={value} onChange={e=>setValue(e.target.value)} placeholder="Вставьте ссылку на тест или введите тему"/>
      <button className="btn btn-primary" disabled={!value.trim()}>Открыть</button>
      <button className="btn" type="button" title="Сохранить ссылку" disabled={!value.trim()} onClick={()=>void save()}><Plus size={15}/>Сохранить</button>
      <button className="btn" type="button" disabled={!value.trim()} onClick={()=>visit('https://www.google.com/search?q='+encodeURIComponent('тест '+value))}><Search size={14}/>Найти тему</button>
    </form>
    <p className="text-xs text-muted">Код учителя введите на сайте. «Найти тему» отправит текст запроса в Google.</p>
  </section>;
}

export function NativePanel({kind}:{kind:'tests'|'computer'|'quiz'}){
  const ready=useNative();
  const {toast,openEducationChat}=useApp();
  const [busy,setBusy]=useState(false);
  const [output,show]=useState('');
  const [qs,setQs]=useState<{prompt:string;answer:string;choices:string[]}[]>([]);
  const [given,answer]=useState<string[]>([]);
  const [graded,grade]=useState(false);
  const [name,setName]=useState('');
  if(!ready)return null;
  const [Icon,title,description,action] = {
    computer:[MousePointerClick,'Точное управление','Снимок выбранного окна, поиск элемента по описанию и клик по маркеру.','Открыть окно'],
    quiz:[FileUp,'Тест из файла','PDF, DOCX, TXT, MD, TSV или JSON. Для самопроверки пишите «вопрос :: ответ» по одному в строке.','Выбрать файл'],
    tests:[FlaskConical,'Тесты проекта','Определить команду по файлам проекта и показать её до запуска.','Выбрать папку'],
  }[kind] as [LucideIcon,string,string,string];
  const run=async()=>{
    const tool=desktop()?.nativeTool;
    if(!tool)return;
    setBusy(true);
    try{
      if(kind==='computer'){await tool('computer');return}
      if(kind==='tests'){
        const r=await tool('tests');
        if(r){setName(r.command);show([r.log,r.failure].filter(Boolean).join('\n'))}
        return;
      }
      const file=await tool('quiz');
      if(file){setName(file.name);grade(false);answer([]);setQs(file.questions);show(file.questions.length?'':file.text)}
    }catch(e){toast('error',(e as Error).message)}finally{setBusy(false)}
  };
  const correct=(i:number)=>(given[i]??'').trim().toLowerCase()===qs[i].answer.trim().toLowerCase();
  return <>
    <section className="studio-native"><Icon size={21} className="text-accent"/><div><strong>{title}</strong><p>{description}</p></div><button disabled={busy} onClick={()=>void run()} className="btn btn-primary">{busy?'Выполняется…':action}<ArrowUpRight size={15}/></button></section>
    {name&&<section className="card mb-4 space-y-3 p-5">
      <div className="flex items-center gap-2"><strong className="flex-1 truncate">{name}</strong><button className="icon-btn" title="Закрыть" onClick={()=>setName('')}><X size={15}/></button></div>
      {output&&<><pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-code p-4 text-xs">{output}</pre><button className="btn" onClick={()=>void openEducationChat({text:(kind==='quiz'?'Объясни задания в документе и предложи тренировочные вопросы.':'Разбери результаты тестов и предложи исправления.')+'\n'+(kind==='tests'?output.slice(-6000):output.slice(0,6000))})}>Разобрать в чате</button></>}
      {qs.map((q,i)=><div key={i} className="space-y-2 rounded-xl bg-raised p-4 text-sm"><strong>{i+1}. {q.prompt}</strong>
        {q.choices.length?q.choices.map(c=><label key={c} className="flex items-center gap-2"><input type="radio" disabled={graded} checked={given[i]===c} onChange={()=>answer(x=>Object.assign([...x],{[i]:c}))}/>{c}</label>):<input disabled={graded} className="input w-full" placeholder="Ваш ответ" value={given[i]??''} onChange={e=>answer(Object.assign([...given],{[i]:e.target.value}))}/>}
        {graded&&<p className={correct(i)?'text-ok':'text-warn'}>{correct(i)?'Верно':`Правильный ответ — ${q.answer}`}</p>}
      </div>)}
      {!!qs.length&&<div className="flex items-center gap-3"><button className="btn btn-primary" onClick={()=>{if(graded)answer([]);grade(!graded)}}><Check size={14}/>{graded?'Пройти заново':'Проверить'}</button>{graded&&`Верно ${qs.filter((_,i)=>correct(i)).length} из ${qs.length}`}</div>}
    </section>}
  </>;
}

