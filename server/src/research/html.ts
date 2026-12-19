import { parse, type DefaultTreeAdapterMap } from 'parse5';
type Node = DefaultTreeAdapterMap['node'];
const hidden = /^(script|noscript|style|template|head|iframe|svg|nav|header|footer|aside|form|button|dialog)$/;
const clutter =
  /(^|[\s_-])(ad|ads|advertisement|advert|banner|navigation|newsletter|cookies?|cookiebanner|consent|sponsored|social|sidebar|popup|onetrust)([\s_-]|$)/i;
const fence = String.fromCharCode(96).repeat(3);
export function mainText(html: string) {
  const tree = parse(html);
  let main: Node | undefined, article: Node | undefined;
  function render(n: Node, pre = false, depth = 0): string {
    if (depth > 100) return '';
    if ('value' in n) return pre ? n.value : n.value.replace(/\s+/g, ' ');
    if (!('childNodes' in n)) return '';
    const tag = n.nodeName;
    if (
      hidden.test(tag) ||
      ('attrs' in n &&
        n.attrs.some(
          (a) =>
            a.name === 'hidden' ||
            (a.name === 'aria-hidden' && a.value === 'true') ||
            (['id', 'class', 'role'].includes(a.name) && clutter.test(a.value)),
        ))
    )
      return '';
    if (tag === 'main') main ??= n;
    if (tag === 'article') article ??= n;
    const body = n.childNodes.map((c) => render(c, pre || tag === 'pre', depth + 1)).join('');
    if (tag === 'pre') return '\n' + fence + '\n' + body + '\n' + fence + '\n';
    if (tag === 'td' || tag === 'th') return '| ' + body.trim().replace(/\|/g, '\\|').replace(/\s+/g, ' ') + ' ';
    if (tag === 'tr') return body.trim() + ' |\n';
    if (tag === 'table') {
      const rows = body.trim().split(/\n+/);
      const count = n.childNodes.flatMap((c) => ('childNodes' in c ? c.childNodes : [])).find((c) => c.nodeName === 'tr');
      if (count && 'childNodes' in count)
        rows.splice(1, 0, '|---'.repeat(count.childNodes.filter((c) => /^t[dh]$/.test(c.nodeName)).length) + '|');
      return '\n' + rows.join('\n') + '\n';
    }
    if (pre) return body;
    return /^(p|h[1-6]|li|blockquote|div|br|section|article)$/.test(tag) ? '\n' + body.trim() + '\n' : body;
  }
  const full = render(tree);
  return (main || article ? render((main ?? article)!) : full).replace(/\n{3,}/g, '\n\n').trim();
}
