/** Preserve every character, preferring paragraph boundaries. Never split a surrogate pair. */
export function splitMessage(text: string, limit: number): string[] {
  const parts: string[] = [];
  const size = Math.max(2, Math.floor(limit));
  let start = 0;
  while (text.length - start > size) {
    const window = text.slice(start, start + size);
    const paragraph = window.lastIndexOf('\n\n');
    const space = Math.max(window.lastIndexOf('\n'), window.lastIndexOf(' '));
    let end = start + size;
    if (paragraph >= size / 3) end = start + paragraph + 2;
    else if (space >= size / 2) end = start + space + 1;
    if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--;
    parts.push(text.slice(start, end));
    start = end;
  }
  parts.push(text.slice(start));
  return parts;
}
