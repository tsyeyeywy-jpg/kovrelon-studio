/**
 * Phase 134/135 — source assessment by WHO publishes a page, never by its search rank.
 * Tiers: 5 official documentation / standards, 4 government, university, research, 3 original
 * repositories and vendor announcements, 2 recognized technical publications, 1 forums / Q&A,
 * 0 unknown. The label is shown next to every source; the model is told which tier each source has.
 */
export interface Quality {
  tier: 0 | 1 | 2 | 3 | 4 | 5;
  kind: 'official' | 'government' | 'academic' | 'repository' | 'vendor' | 'publication' | 'community' | 'unknown';
  label: string;
}

/** Official technical documentation (Phase 135). Topic keywords route Technical Documentation searches. */
export const OFFICIAL_DOCS: { host: RegExp; name: string; site: string; topics: RegExp }[] = [
  { host: /(^|\.)learn\.microsoft\.com$|(^|\.)docs\.microsoft\.com$/, name: 'Microsoft Learn', site: 'learn.microsoft.com', topics: /(windows|win32|winapi|directx|direct3d|d3d1[12]|dxgi|hlsl|dx12|\.net|c#|csharp|msvc|visual studio|powershell|wpf|winui|uwp|com\b|hresult|kernel32|user32|registry|реестр)/i },
  { host: /(^|\.)developer\.nvidia\.com$|(^|\.)docs\.nvidia\.com$/, name: 'NVIDIA Developer', site: 'developer.nvidia.com', topics: /(nvidia|cuda|nsight|dlss|rtx|geforce|tensorrt|optix|nvapi)/i },
  { host: /(^|\.)gpuopen\.com$/, name: 'AMD GPUOpen', site: 'gpuopen.com', topics: /(amd|radeon|fsr|rdna|gpuopen|rocm)/i },
  { host: /(^|\.)khronos\.org$|(^|\.)registry\.khronos\.org$|(^|\.)docs\.vulkan\.org$/, name: 'Khronos Group', site: 'registry.khronos.org', topics: /(vulkan|opengl|glsl|spir-?v|opencl|khronos|gltf)/i },
  { host: /(^|\.)dev\.epicgames\.com$|(^|\.)docs\.unrealengine\.com$/, name: 'Unreal Engine', site: 'dev.epicgames.com', topics: /(unreal|ue5|ue4|blueprint|uobject|aactor|niagara|lumen|nanite)/i },
  { host: /(^|\.)docs\.github\.com$/, name: 'GitHub Docs', site: 'docs.github.com', topics: /(github|actions|workflow yaml|gh cli|pull request)/i },
  { host: /(^|\.)ollama\.com$|github\.com\/ollama\/ollama/, name: 'Ollama', site: 'ollama.com', topics: /(ollama|modelfile|gguf|num_ctx|keep_alive)/i },
  { host: /(^|\.)docs\.python\.org$/, name: 'Python documentation', site: 'docs.python.org', topics: /(python|pip|asyncio|pathlib|numpy|pandas|\.py\b)/i },
  { host: /(^|\.)developer\.mozilla\.org$/, name: 'MDN Web Docs', site: 'developer.mozilla.org', topics: /(javascript|html|css|dom|web api|fetch|webgl|webgpu|mdn|typescript)/i },
  { host: /(^|\.)doc\.rust-lang\.org$|(^|\.)docs\.rs$/, name: 'Rust documentation', site: 'doc.rust-lang.org', topics: /(rust|cargo|crate|tokio|serde)/i },
  { host: /(^|\.)nodejs\.org$/, name: 'Node.js documentation', site: 'nodejs.org', topics: /(node\.?js|npm|libuv|node:)/i },
  { host: /(^|\.)typescriptlang\.org$/, name: 'TypeScript', site: 'typescriptlang.org', topics: /(typescript|tsconfig)/i },
  { host: /(^|\.)en\.cppreference\.com$|(^|\.)isocpp\.org$/, name: 'C++ reference', site: 'en.cppreference.com', topics: /(c\+\+|std::|stl|cpp)/i },
  { host: /(^|\.)w3\.org$|(^|\.)whatwg\.org$|(^|\.)ietf\.org$|(^|\.)rfc-editor\.org$/, name: 'Стандарт', site: 'w3.org', topics: /(rfc|w3c|whatwg|standard)/i },
];

const PUBLICATIONS = /(^|\.)(arstechnica\.com|anandtech\.com|tomshardware\.com|phoronix\.com|lwn\.net|theverge\.com|techcrunch\.com|wired\.com|ieee\.org|acm\.org|infoq\.com|realtimerendering\.com|gamedeveloper\.com|digitalfoundry\.net|nature\.com|science\.org|reuters\.com|apnews\.com|bbc\.co\.uk|bbc\.com)$/;
const COMMUNITY = /(^|\.)(stackoverflow\.com|stackexchange\.com|superuser\.com|serverfault\.com|reddit\.com|quora\.com|medium\.com|dev\.to|habr\.com|forum|forums|discord|answers\.microsoft\.com|community\.)/;
const ACADEMIC = /(^|\.)(arxiv\.org|doi\.org|semanticscholar\.org|ncbi\.nlm\.nih\.gov|pubmed|researchgate\.net|springer\.com|sciencedirect\.com|jstor\.org|acm\.org|ieeexplore\.ieee\.org)$|\.edu$|\.ac\.[a-z]{2}$|(^|\.)uni-[a-z-]+\.de$/;
const GOV = /\.gov$|\.gov\.[a-z]{2}$|\.gouv\.fr$|\.gc\.ca$|\.europa\.eu$|\.mil$|(^|\.)gov\.ua$|\.gov\.ua$/;
const VENDOR = /(^|\.)(microsoft\.com|nvidia\.com|amd\.com|intel\.com|apple\.com|google\.com|blog\.google|developers\.google\.com|android\.com|mozilla\.org|python\.org|nodejs\.org|rust-lang\.org|epicgames\.com|unity\.com|docs\.unity3d\.com|steamworks|valvesoftware\.com|anthropic\.com|openai\.com|meta\.com|ai\.meta\.com|qwenlm\.github\.io|deepseek\.com|mistral\.ai|huggingface\.co)$/;

export function assess(url: string): Quality {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return { tier: 0, kind: 'unknown', label: 'неизвестный источник' };
  }
  const full = host + new URL(url).pathname;
  const doc = OFFICIAL_DOCS.find((d) => d.host.test(host) || d.host.test(full));
  if (doc) return { tier: 5, kind: 'official', label: `официальная документация (${doc.name})` };
  if (GOV.test(host)) return { tier: 4, kind: 'government', label: 'государственный сайт' };
  if (ACADEMIC.test(host)) return { tier: 4, kind: 'academic', label: 'университет или научная публикация' };
  if (host === 'github.com' || host.endsWith('.github.io') || host === 'gitlab.com') return { tier: 3, kind: 'repository', label: 'репозиторий (проверьте, что он оригинальный)' };
  if (VENDOR.test(host)) return { tier: 3, kind: 'vendor', label: 'сайт компании-разработчика' };
  if (PUBLICATIONS.test(host)) return { tier: 2, kind: 'publication', label: 'техническое или новостное издание' };
  if (COMMUNITY.test(host)) return { tier: 1, kind: 'community', label: 'форум или блог (мнение, не первоисточник)' };
  return { tier: 0, kind: 'unknown', label: 'источник без оценки' };
}

/** Official sites for a technical question (Technical Documentation mode). */
export function docSitesFor(question: string): string[] {
  const s = OFFICIAL_DOCS.filter((d) => d.topics.test(question)).map((d) => d.site);
  return [...new Set(s)].slice(0, 3);
}

export function domainOf(url: string) {
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    const parts = h.split('.');
    // Registrable-ish domain: last two labels (three for co.uk-like suffixes).
    return parts.length > 2 && /^(co|com|org|gov|ac|edu)$/.test(parts.at(-2)!) ? parts.slice(-3).join('.') : parts.slice(-2).join('.');
  } catch {
    return url;
  }
}
