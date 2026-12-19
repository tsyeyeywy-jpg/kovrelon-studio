import { Markdown } from './Markdown';
import { splitPlan, TaskPlan } from './TaskPlan';

export function PlanText({ text, streaming, hasPlan }: { text: string; streaming?: boolean; hasPlan?: boolean }) {
  const plan = splitPlan(text);
  if (!plan) return <Markdown text={text} streaming={streaming} />;
  return <>
    {plan.before.trim() && <Markdown text={plan.before} />}
    {!hasPlan && <TaskPlan items={plan.items} />}
    {plan.after.trim() && <Markdown text={plan.after} streaming={streaming} />}
  </>;
}
