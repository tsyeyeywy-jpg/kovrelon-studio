/** Study notes are ordinary local memory rows tagged `[education]`, not a hidden profile. */
export function formatStudyNote(n) {
    const line = (s) => s.replace(/\r?\n/g, ' ').trim();
    return `[education]\nsubject: ${line(n.subject)}\ntopic: ${line(n.topic)}\nmistake: ${n.mistake.trim()}`;
}
export function parseStudyNote(content) {
    const lines = content.split(/\n/);
    const take = (k) => {
        const i = lines.findIndex((l) => l.startsWith(`${k}: `));
        if (i < 0)
            return '';
        if (k !== 'mistake')
            return lines[i].slice(k.length + 2).trim();
        return [lines[i].slice(k.length + 2), ...lines.slice(i + 1)].join('\n').trim();
    };
    return { subject: take('subject'), topic: take('topic'), mistake: take('mistake') };
}
export function studyLine(content) {
    const n = parseStudyNote(content);
    if (!content.startsWith('[education]'))
        return content.replace(/\s+/g, ' ').slice(0, 400);
    return `subject: ${n.subject}; topic: ${n.topic}; mistake: ${n.mistake.replace(/\s+/g, ' ')}`.slice(0, 500);
}
//# sourceMappingURL=notes.js.map