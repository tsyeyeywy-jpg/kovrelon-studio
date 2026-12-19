// Monaco is bundled locally (no CDN: the CSP allows only 'self'). Only the
// core editor worker and syntax-highlighting grammars are included to keep the
// bundle small; there are no language servers.
import * as monaco from 'monaco-editor/editor/editor.api';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
// Icon font for the editor UI (not reachable through the package exports map).
import '../../../../node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.css';
import 'monaco-editor/languages/definitions/cpp/register';
import 'monaco-editor/languages/definitions/csharp/register';
import 'monaco-editor/languages/definitions/javascript/register';
import 'monaco-editor/languages/definitions/typescript/register';
import 'monaco-editor/languages/definitions/python/register';
import 'monaco-editor/languages/definitions/rust/register';
import 'monaco-editor/languages/definitions/go/register';
import 'monaco-editor/languages/definitions/java/register';
import 'monaco-editor/languages/definitions/lua/register';
import 'monaco-editor/languages/definitions/shell/register';
import 'monaco-editor/languages/definitions/powershell/register';
import 'monaco-editor/languages/definitions/bat/register';
import 'monaco-editor/languages/definitions/markdown/register';
import 'monaco-editor/languages/definitions/yaml/register';
import 'monaco-editor/languages/definitions/ini/register';
import 'monaco-editor/languages/definitions/xml/register';
import 'monaco-editor/languages/definitions/html/register';
import 'monaco-editor/languages/definitions/css/register';
import 'monaco-editor/languages/definitions/sql/register';

(self as unknown as { MonacoEnvironment: unknown }).MonacoEnvironment = { getWorker: () => new EditorWorker() };

function syncTheme() {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const token = (name: string) => style.getPropertyValue('--' + name).trim();
  monaco.editor.defineTheme('nexus', {
    base: root.dataset.theme === 'light' ? 'vs' : 'vs-dark', inherit: true, rules: [],
    colors: {
      'editor.background': token('code-bg'), 'editorGutter.background': token('code-bg'),
      'editor.foreground': token('text'), 'editor.lineHighlightBackground': token('hover'),
      'editorCursor.foreground': token('accent'), 'editorLineNumber.foreground': token('muted'),
      'editor.selectionBackground': token('accent') + '44', 'editorWidget.border': token('line'),
    },
  });
  monaco.editor.setTheme('nexus');
}
syncTheme();
window.addEventListener('nexus-theme', syncTheme);

const EXT: Record<string, string> = {
  c: 'cpp', h: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', inl: 'cpp', ixx: 'cpp',
  hlsl: 'cpp', hlsli: 'cpp', fx: 'cpp', glsl: 'cpp', vert: 'cpp', frag: 'cpp', comp: 'cpp', shader: 'cpp', usf: 'cpp', ush: 'cpp',
  cs: 'csharp', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript', mts: 'typescript',
  py: 'python', rs: 'rust', go: 'go', java: 'java', lua: 'lua', sh: 'shell', bash: 'shell', ps1: 'powershell', psm1: 'powershell', bat: 'bat', cmd: 'bat',
  md: 'markdown', yml: 'yaml', yaml: 'yaml', ini: 'ini', toml: 'ini', cfg: 'ini', xml: 'xml', vcxproj: 'xml', props: 'xml', uproject: 'json',
  html: 'html', htm: 'html', css: 'css', sql: 'sql', json: 'json', cmake: 'plaintext', txt: 'plaintext',
};
export function languageFor(path: string): string {
  const base = path.split('/').pop()!.toLowerCase();
  if (base === 'cmakelists.txt') return 'plaintext';
  return EXT[base.split('.').pop() ?? ''] ?? 'plaintext';
}

export { monaco };
