import { z } from 'zod';
/**
 * Local quiz grading. The model may write questions or explain a miss.
 * It does not grade, and nothing is submitted anywhere.
 */
const Choice = z.object({ id: z.string().min(1).max(16), text: z.string().min(1).max(500) }).strict();
export const QuizQuestionSchema = z.discriminatedUnion('kind', [
    z.object({ id: z.string().min(1).max(40), kind: z.literal('mc'), prompt: z.string().min(1).max(2000), choices: z.array(Choice).min(2).max(6), answer: z.string().min(1).max(16), image: z.boolean().optional() }).strict(),
    z.object({ id: z.string().min(1).max(40), kind: z.literal('tf'), prompt: z.string().min(1).max(2000), answer: z.boolean(), image: z.boolean().optional() }).strict(),
    z.object({ id: z.string().min(1).max(40), kind: z.literal('short'), prompt: z.string().min(1).max(2000), answer: z.string().min(1).max(500), image: z.boolean().optional() }).strict(),
    z.object({ id: z.string().min(1).max(40), kind: z.literal('math'), prompt: z.string().min(1).max(2000), answer: z.number().finite(), tolerance: z.number().min(0).max(1).optional(), image: z.boolean().optional() }).strict(),
]);
const TRUE = new Set(['true', 't', 'yes', 'y', '1', 'да', 'истина', 'верно']);
const FALSE = new Set(['false', 'f', 'no', 'n', '0', 'нет', 'ложь', 'неверно']);
export function normText(s) {
    return s.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ');
}
/** + - * / and parentheses. Returns null when the text is not that grammar. */
export function evalMath(expr) {
    const s = expr.replace(/\s+/g, '').replace(/,/g, '.');
    if (!s)
        return null;
    if (!/^[0-9.+\-*/()]+$/.test(s)) {
        const n = Number(s);
        return Number.isFinite(n) ? n : null;
    }
    let i = 0;
    const peek = () => s[i] ?? '';
    function num() {
        const start = i;
        if (peek() === '+' || peek() === '-')
            i++;
        while (/[0-9.]/.test(peek()))
            i++;
        if (i === start || (i === start + 1 && (s[start] === '+' || s[start] === '-')))
            return null;
        const n = Number(s.slice(start, i));
        return Number.isFinite(n) ? n : null;
    }
    function exprAdd() {
        let left = exprMul();
        if (left === null)
            return null;
        while (peek() === '+' || peek() === '-') {
            const op = peek();
            i++;
            const right = exprMul();
            if (right === null)
                return null;
            left = op === '+' ? left + right : left - right;
        }
        return left;
    }
    function exprMul() {
        let left = exprAtom();
        if (left === null)
            return null;
        while (peek() === '*' || peek() === '/') {
            const op = peek();
            i++;
            const right = exprAtom();
            if (right === null || (op === '/' && right === 0))
                return null;
            left = op === '*' ? left * right : left / right;
        }
        return left;
    }
    function exprAtom() {
        if (peek() === '(') {
            i++;
            const v = exprAdd();
            if (peek() !== ')')
                return null;
            i++;
            return v;
        }
        return num();
    }
    const v = exprAdd();
    return v !== null && i === s.length ? v : null;
}
function expectedLabel(q) {
    if (q.kind === 'mc')
        return q.choices.find((c) => c.id === q.answer)?.text ?? q.answer;
    if (q.kind === 'tf')
        return q.answer ? 'верно' : 'неверно';
    if (q.kind === 'math')
        return String(q.answer);
    return q.answer;
}
/**
 * Grade on this computer. Image questions stay ungraded when `vision` is false:
 * a text model is not told that it saw the picture.
 */
export function gradeQuiz(questions, answers, vision) {
    const items = [];
    for (const q of questions) {
        const given = String(answers[q.id] ?? '');
        if (q.image && !vision) {
            items.push({ id: q.id, correct: null, given, expected: expectedLabel(q), note: 'Модель не видит изображение — вопрос не оценён.' });
            continue;
        }
        let correct = false;
        if (q.kind === 'mc') {
            const byId = q.choices.some((c) => c.id === given.trim());
            const byText = q.choices.find((c) => normText(c.text) === normText(given));
            correct = (byId && given.trim() === q.answer) || byText?.id === q.answer;
        }
        else if (q.kind === 'tf') {
            const t = normText(given);
            const v = TRUE.has(t) ? true : FALSE.has(t) ? false : null;
            correct = v !== null && v === q.answer;
        }
        else if (q.kind === 'short') {
            correct = normText(given) === normText(q.answer);
        }
        else {
            const n = evalMath(given);
            const tol = q.tolerance ?? 1e-6;
            correct = n !== null && Math.abs(n - q.answer) <= tol;
        }
        items.push({ id: q.id, correct, given, expected: expectedLabel(q) });
    }
    const gradedItems = items.filter((i) => i.correct !== null);
    return { items, correct: gradedItems.filter((i) => i.correct).length, graded: gradedItems.length };
}
/** Turn a model reply into questions. Invalid JSON is an error, not a made-up quiz. */
export function parseModelQuiz(text, allowImages) {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
    const raw = (fenced?.[1] ?? text).trim();
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start < 0 || end <= start)
        throw new Error('Модель не вернула JSON с вопросами');
    let parsed;
    try {
        parsed = JSON.parse(raw.slice(start, end + 1));
    }
    catch (e) {
        throw new Error(`JSON квиза не разобран: ${e.message}`);
    }
    const list = Array.isArray(parsed) ? parsed : parsed.questions;
    if (!Array.isArray(list) || !list.length)
        throw new Error('В ответе модели нет списка questions');
    const warnings = [];
    const questions = [];
    for (const [idx, item] of list.slice(0, 20).entries()) {
        const row = item;
        const kind = row.kind;
        const id = String(row.id ?? `q${idx + 1}`).replace(/[^a-z0-9_-]/gi, '').slice(0, 40) || `q${idx + 1}`;
        const prompt = String(row.prompt ?? row.question ?? '').slice(0, 2000);
        const image = row.image === true;
        if (!prompt) {
            warnings.push(`Вопрос ${idx + 1} без текста пропущен`);
            continue;
        }
        if (image && !allowImages) {
            warnings.push(`Вопрос «${prompt.slice(0, 80)}» ссылается на картинку и пропущен: выбранная модель не видит изображения`);
            continue;
        }
        let candidate;
        if (kind === 'mc') {
            const choices = Array.isArray(row.choices) ? row.choices : [];
            const mapped = choices.slice(0, 6).map((c, i) => {
                if (typeof c === 'string')
                    return { id: String.fromCharCode(97 + i), text: c.slice(0, 500) };
                const o = c;
                return { id: String(o.id ?? String.fromCharCode(97 + i)).slice(0, 16), text: String(o.text ?? '').slice(0, 500) };
            }).filter((c) => c.text.trim());
            const ans = row.answer;
            const answer = typeof ans === 'number' ? mapped[ans]?.id ?? '' : String(ans ?? '');
            candidate = { id, kind: 'mc', prompt, choices: mapped, answer, ...(image ? { image: true } : {}) };
        }
        else if (kind === 'tf') {
            candidate = { id, kind: 'tf', prompt, answer: row.answer === true || row.answer === 'true', ...(image ? { image: true } : {}) };
        }
        else if (kind === 'short') {
            candidate = { id, kind: 'short', prompt, answer: String(row.answer ?? '').slice(0, 500), ...(image ? { image: true } : {}) };
        }
        else if (kind === 'math') {
            const n = typeof row.answer === 'number' ? row.answer : Number(row.answer);
            candidate = { id, kind: 'math', prompt, answer: n, ...(image ? { image: true } : {}) };
        }
        else {
            warnings.push(`Вопрос ${idx + 1}: неизвестный kind «${String(kind)}» пропущен`);
            continue;
        }
        const checked = QuizQuestionSchema.safeParse(candidate);
        if (!checked.success)
            warnings.push(`Вопрос ${idx + 1} не прошёл проверку и пропущен`);
        else
            questions.push(checked.data);
    }
    if (!questions.length)
        throw new Error(warnings[0] ?? 'Модель не дала ни одного пригодного вопроса');
    return { questions, warnings };
}
export const QUIZ_GENERATE_PROMPT = `Составь учебный квиз и верни только JSON вида {"questions":[...]}.
Каждый вопрос: kind "mc" | "tf" | "short" | "math".
mc: prompt, choices (2–4 строки), answer — индекс правильного варианта с нуля.
tf: prompt, answer true или false.
short: prompt, answer — короткая эталонная строка.
math: prompt, answer — число.
Не добавляй вопросы с картинками, если об этом не сказано отдельно. Не пиши текст вне JSON.`;
//# sourceMappingURL=quiz.js.map