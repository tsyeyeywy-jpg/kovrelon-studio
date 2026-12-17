import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../src/components/Markdown';
import { DICTS } from '../src/lib/i18n';
import { bytes, tokPerSec } from '../src/lib/format';

describe('markdown safety', () => {
  it('does not render raw HTML from model output', () => {
    const html = renderToStaticMarkup(<Markdown text={'<img src=x onerror="alert(1)"><script>alert(2)</script> **ok**'} />);
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img'); // shown as inert text
    expect(html).toContain('<strong>ok</strong>');
  });
  it('strips javascript: links and marks links noopener', () => {
    const html = renderToStaticMarkup(<Markdown text={'[a](javascript:alert(1)) [b](https://ollama.com)'} />);
    expect(html).not.toContain('javascript:');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });
  it('renders code blocks with highlighting and math with KaTeX', () => {
    const html = renderToStaticMarkup(<Markdown text={'```cpp\nint main() { return 0; }\n```\n\n$E=mc^2$'} />);
    expect(html).toContain('hljs');
    expect(html).toContain('katex');
  });
});

describe('i18n', () => {
  it('ru, uk and en define the same keys', () => {
    const ru = Object.keys(DICTS.ru).sort();
    expect(Object.keys(DICTS.en).sort()).toEqual(ru);
    expect(Object.keys(DICTS.uk).sort()).toEqual(ru);
  });
});

describe('format', () => {
  it('formats sizes and tokens/s from Ollama metrics', () => {
    expect(bytes(1536)).toBe('1.5 KB');
    expect(tokPerSec({ eval_count: 100, eval_duration: 2e9 })).toBe(50);
    expect(tokPerSec({ eval_count: 0 })).toBeNull();
  });
});
