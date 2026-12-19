/**
 * Phase 132 — search providers. Each one is an officially documented API or a service the user runs
 * themselves. No scraping of google.com, no unofficial endpoints, no silent fallback: if the chosen
 * provider is not configured or fails, the research reports that instead of switching providers.
 */
export type SearchProviderId = 'google' | 'serpapi' | 'brave' | 'tavily' | 'searxng' | 'duckduckgo';
export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  /** ISO or provider text date when the provider returns one. */
  date?: string;
  rank: number;
}
export interface ProviderInfo {
  id: SearchProviderId;
  name: string;
  /** Engine whose results are returned (shown in progress: only the provider actually used). */
  engine: string;
  needs: ('key' | 'cx' | 'url')[];
  pricing: string;
  limits: string;
  docs: string;
  warning?: string;
}

/** Facts checked on 2026-12-18 (see docs/WEB_SEARCH.md for sources). Shown in Settings next to each provider. */
export const PROVIDER_INFO: Record<SearchProviderId, ProviderInfo> = {
  google: {
    id: 'google', name: 'Google Programmable Search (Custom Search JSON API)', engine: 'Google', needs: ['key', 'cx'],
    pricing: 'Для существующих клиентов: 100 запросов в день бесплатно, затем $5 за 1000 (по данным страницы API).',
    limits: 'До 10 результатов на запрос. Новые поисковые системы ищут максимум по 50 доменам.',
    docs: 'https://developers.google.com/custom-search/v1/overview',
    warning: 'Google закрыл этот API для новых клиентов и прекращает его работу 1 января 2027 года. Работает только с ключом, полученным раньше.',
  },
  serpapi: {
    id: 'serpapi', name: 'Google через SerpApi', engine: 'Google', needs: ['key'],
    pricing: 'Платный сторонний сервис с ограниченным бесплатным планом; актуальные цены — на serpapi.com/pricing.',
    limits: 'Запросы идут на серверы SerpApi, которые получают выдачу Google. Лимиты зависят от тарифа.',
    docs: 'https://serpapi.com/search-api',
  },
  brave: {
    id: 'brave', name: 'Brave Search API', engine: 'Brave', needs: ['key'],
    pricing: 'Около $5 за 1000 запросов, ежемесячно $5 кредитов; нужна банковская карта (условия меняются — проверьте страницу тарифов).',
    limits: 'Собственный индекс Brave. Ограничение частоты зависит от тарифа.',
    docs: 'https://api-dashboard.search.brave.com/documentation',
  },
  tavily: {
    id:'tavily', name:'Tavily Search', engine:'Tavily', needs:['key'],
    pricing:'Требуется ключ Tavily. Расход зависит от тарифа.',
    limits:'Базовый поиск до 10 результатов. Страницы читает Kovrelon.',
    docs:'https://docs.tavily.com/documentation/api-reference/endpoint/search',
  },
  searxng: {
    id: 'searxng', name: 'SearXNG · локально', engine: 'SearXNG', needs: ['url'],
    pricing: 'Без ключей. Автозапуск через uvx или ваш локальный сервер с JSON.',
    limits: 'Резервный поиск через free-search-mcp. До 10 запросов в минуту.',
    docs: 'https://docs.searxng.org/dev/search_api.html',
  },
  duckduckgo: {
    id: 'duckduckgo', name: 'DuckDuckGo (HTML, без ключа)', engine: 'DuckDuckGo', needs: [],
    pricing: 'Бесплатно, без ключа.',
    limits: 'Неофициальная HTML-страница: может отвечать капчей или блокировать частые запросы. Используется только если вы выбрали её явно.',
    docs: 'https://duckduckgo.com',
  },
};

export interface ProviderConfig {
  key?: string | null;
  cx?: string | null;
  url?: string | null;
}

const UA = 'KovrelonStudio/0.9 (+local desktop app; research)';

async function getJson(f: typeof fetch, url: string, signal: AbortSignal, headers: Record<string, string> = {}, body?: string) {
  const r = await f(url, { method:body?'POST':'GET',body,redirect:'error',headers: { 'user-agent': UA, accept: 'application/json', ...headers }, signal: AbortSignal.any([AbortSignal.timeout(15_000), signal]) });
  const text = await r.text();
  if (r.status === 429) throw new Error('Провайдер ограничил частоту запросов (HTTP 429). Подождите или проверьте тариф.');
  if (r.status === 401 || r.status === 403) throw new Error(`Провайдер отказал в доступе (HTTP ${r.status}): проверьте ключ и права.`);
  if (!r.ok) throw new Error(`Провайдер ответил HTTP ${r.status}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Провайдер вернул не JSON');
  }
}

/**
 * Query one provider. `bases` lets tests point providers at a local server; in the app they are the
 * documented public endpoints.
 */
export async function searchProvider(id: SearchProviderId, query: string, cfg: ProviderConfig, signal: AbortSignal, o: { n?: number; fetchImpl?: typeof fetch; bases?: Partial<Record<SearchProviderId, string>> } = {}): Promise<SearchHit[]> {
  const f = o.fetchImpl ?? fetch;
  const n = Math.min(10, o.n ?? 8);
  const q = encodeURIComponent(query.slice(0, 400));
  const b = o.bases ?? {};
  const need = (k: keyof ProviderConfig, what: string) => {
    const v = cfg[k]?.trim();
    if (!v) throw new Error(`${PROVIDER_INFO[id].name}: не задан ${what} (Настройки → Веб-поиск)`);
    return v;
  };
  if (id === 'google') {
    const key = need('key', 'API-ключ');
    const cx = need('cx', 'идентификатор поисковой системы (cx)');
    const j = await getJson(f, `${b.google ?? 'https://www.googleapis.com'}/customsearch/v1?key=${encodeURIComponent(key)}&cx=${encodeURIComponent(cx)}&num=${n}&q=${q}`, signal);
    if (j.error) throw new Error(`Google: ${j.error.message ?? 'ошибка API'}`);
    return (j.items ?? []).map((it: { title: string; link: string; snippet?: string; pagemap?: { metatags?: Record<string, string>[] } }, i: number) => ({
      title: it.title, url: it.link, snippet: it.snippet ?? '', rank: i + 1,
      date: it.pagemap?.metatags?.[0]?.['article:published_time'] ?? it.pagemap?.metatags?.[0]?.['og:updated_time'],
    }));
  }
  if (id === 'serpapi') {
    const key = need('key', 'API-ключ SerpApi');
    const j = await getJson(f, `${b.serpapi ?? 'https://serpapi.com'}/search.json?engine=google&num=${n}&q=${q}&api_key=${encodeURIComponent(key)}`, signal);
    if (j.error) throw new Error(`SerpApi: ${j.error}`);
    return (j.organic_results ?? []).slice(0, n).map((it: { title: string; link: string; snippet?: string; date?: string; position?: number }, i: number) => ({ title: it.title, url: it.link, snippet: it.snippet ?? '', date: it.date, rank: it.position ?? i + 1 }));
  }
  if (id === 'brave') {
    const key = need('key', 'API-ключ Brave');
    const j = await getJson(f, `${b.brave ?? 'https://api.search.brave.com'}/res/v1/web/search?count=${n}&q=${q}`, signal, { 'x-subscription-token': key });
    return (j.web?.results ?? []).slice(0, n).map((it: { title: string; url: string; description?: string; page_age?: string; age?: string }, i: number) => ({ title: stripTags(it.title), url: it.url, snippet: stripTags(it.description ?? ''), date: it.page_age ?? it.age, rank: i + 1 }));
  }
  if (id === 'tavily') {
    const key=need('key','API-ключ Tavily');
    const j=await getJson(f,(b.tavily ?? 'https://api.tavily.com')+'/search',signal,
      { authorization:'Bearer '+key,'content-type':'application/json' },
      JSON.stringify({query:query.slice(0,400),search_depth:'basic',max_results:n,include_published_date:true,include_answer:false}));
    if(!Array.isArray(j.results)) throw Error('Tavily вернул ответ без списка результатов');
    return j.results.slice(0,n).flatMap((it:{url?:string;title?:string;content?:string;published_date?:string},i:number)=>
      it.url && /^https?:\/\//i.test(it.url) ? [{url:it.url,title:stripTags(it.title??it.url),snippet:stripTags(it.content??''),date:it.published_date,rank:i+1}] : []);
  }
  if (id === 'searxng') {
    const base = need('url', 'адрес сервера SearXNG').replace(/\/+$/, '');
    if (!/^https?:\/\//.test(base)) throw new Error('Адрес SearXNG должен начинаться с http:// или https://');
    const j = await getJson(f, `${base}/search?format=json&q=${q}`, signal);
    return (j.results ?? []).slice(0, n).map((it: { title: string; url: string; content?: string; publishedDate?: string }, i: number) => ({ title: it.title, url: it.url, snippet: it.content ?? '', date: it.publishedDate ?? undefined, rank: i + 1 }));
  }
  // DuckDuckGo HTML endpoint — only when the user chose it explicitly.
  const r = await f(`${b.duckduckgo ?? 'https://html.duckduckgo.com'}/html/?q=${q}`, { headers: { 'user-agent': UA }, signal: AbortSignal.any([AbortSignal.timeout(15_000), signal]) });
  if (!r.ok) throw new Error(`DuckDuckGo ответил HTTP ${r.status}`);
  const html = await r.text();
  if (/anomaly|captcha/i.test(html) && !/result__a/.test(html)) throw new Error('DuckDuckGo показал проверку на робота; Kovrelon её не обходит. Выберите другой провайдер.');
  const out: SearchHit[] = [];
  const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?(?:<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>)?/g;
  for (let m; (m = re.exec(html)) && out.length < n; ) {
    let url = m[1]!.replace(/&amp;/g, '&');
    const ud = /[?&]uddg=([^&]+)/.exec(url);
    if (ud) url = decodeURIComponent(ud[1]!);
    if (url.startsWith('//')) url = `https:${url}`;
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    out.push({ title: stripTags(m[2]!), url, snippet: stripTags(m[3] ?? ''), rank: out.length + 1 });
  }
  return out;
}

export function stripTags(s: string) {
  return s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}

/** "Google in your browser": a plain search URL the user opens themselves (nothing is read by Kovrelon). */
export function googleSearchUrl(q: string) {
  return `https://www.google.com/search?q=${encodeURIComponent(q.slice(0, 400))}`;
}
