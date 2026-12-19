// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, fireEvent, screen } from '@testing-library/react';
import { useApp } from '../src/store';
import { SourcesPanel } from '../src/components/research/Sources';
import { WebMenu } from '../src/components/composer/WebMenu';

const original = useApp.getState();
afterEach(() => {
  cleanup();
  useApp.setState(original, true);
});

it('keeps search off in new conversations and enables it explicitly', () => {
  const updateConversation = vi.fn();
  useApp.setState({ current: { id: 'chat', options: {} } as never, settings: { network: { web: true } } as never, updateConversation });
  render(<WebMenu draft="" />);
  const toggle = screen.getByRole('switch', { name: 'Веб-поиск' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(toggle);
  expect(updateConversation).toHaveBeenCalledWith('chat', { options: expect.objectContaining({ webMode: 'google', web: true }) });
});
it('opens local search details with URLs, queries, engines, errors and evidence count', () => {
  const url = 'https://example.org/manual';
  render(
    <SourcesPanel
      m={{ id: 'm' } as never}
      step={{
        phase: 'sources',
        content: '',
        research: {
          keyless: true,
          provider: 'searxng',
          engine: 'free-search-mcp',
          level: 'standard',
          mode: 'google',
          queries: ['Ollama cli'],
          requests: 3,
          ms: 1550,
          domains: 1,
          notes: [],
          evidence: 2,
        },
        sources: [
          {
            kind: 'web',
            title: 'CLI',
            engine: 'duckduckgo',
            fetched: true,
            fetchedAt: 123456,
            passages: ['Ollama manual excerpt'],
            url,
            n: 1,
            snippet: 'text',
          },
          {
            kind: 'web',
            title: 'Unavailable',
            engine: 'mojeek',
            fetched: false,
            url: 'https://example.org/error',
            n: 2,
            snippet: 'limited',
            error: 'timeout',
          },
        ],
      }}
    />,
  );
  expect(screen.getByText('Нет подтверждения')).toBeTruthy();
  fireEvent.click(screen.getByText(/free-search-mcp · прочитано 1 из 2/));
  expect(screen.getByRole('link', { name: url }).getAttribute('href')).toBe(url);
  for (const part of ['free-search-mcp', 'duckduckgo', 'Ollama cli', '2 фрагм.', 'timeout', 'Ollama manual excerpt'])
    expect(document.body.textContent).toContain(part);
});

it('never shows a success badge for URL matches and retries only the last answer',()=>{
  const regenerate=vi.fn();
  useApp.setState({messages:[{id:'m'} as never],stream:null,regenerate});
  const {container}=render(<SourcesPanel m={{id:'m'} as never} step={{phase:'sources',content:'',
    research:{provider:'brave',engine:'Brave',mode:'google',level:'quick',queries:['test'],requests:2,domains:1,ms:210,notes:[],
      check:{cited:[1],invalid:[],weak:[],uncited:[],unverifiedApis:[]}},
    sources:[{kind:'web',n:1,fetched:true,title:'test',url:'https://example.com',snippet:'result',passages:['a passage']}]
  }}/>);
  expect(container.querySelector('.badge-ok')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Повторить поиск'}));
  expect(regenerate).toHaveBeenCalledOnce();
});
