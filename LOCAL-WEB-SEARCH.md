# Keyless web search for Ollama

## First start

1. Select your installed local Ollama model. In the new chat, search is disabled by default.
2. Turn on the "Web Search" switch in the input field. When you turn it on for the first time, confirm network access. From the globe menu, you can select automatic search, per-post search, documentation, or deep dive.
3. For autorun you need [uv](https://docs.astral.sh/uv/getting-started/installation/) with the `uvx` command available in PATH. If uv is installed while the application is open, restart Kovrelon. A separate Google key is not needed.
4. In the web search settings, select "SearXNG · Locally". This is the default choice for a new profile. For an old profile with a configured provider, check the selection manually. Saved settings from other providers remain available.
5. Click “Check with this request” or ask a question in the chat. Expand “Search → Sources → Retrieval” under the answer. The card shows requests, engines, read and unavailable pages, time and number of selected fragments.

The search process, text reading and selection, the cache and the selected local model operate locally. The search itself requires the Internet. External search engines receive public requests, and sites see hits to pages. The question is used in its entirety and in an abbreviated version. Do not enter personal information or proprietary project data in this mode. Attachments, memory, conversation history, and project files are not added to requests. The check rejects multiline text, shared secrets, and paths, but does not recognize all sensitive data. In agent mode, enable a separate web search checkbox and check the arguments of each call before confirming.

## How the search is started

The built-in mode at `http://127.0.0.1:11888` first checks `/healthz`. If the service is missing, the MCP client runs the pinned package via stdio. It may take longer to download Python and packages for the first time. The installer does not contain a copy of Python or uv.

```text
uvx --python 3.12 easy-searxng-mcp-server==2026.11.30.0 --embedded --sxng-host 127.0.0.1 --sxng-port 11888
uvx --python 3.12 free-search-mcp==0.18.2
```

The second process is used when SearXNG fails or there are no results or topic matches. Search through MCP is limited to DuckDuckGo, Mojeek, Bing and Google News engines. The composition of the actual output depends on the network and the availability of engines. Kovrelon closes its MCP connections after five minutes of inactivity and when the server is stopped. The external server remains under user control.

If SearXNG is already running in Docker, set it to a local address, for example `http://127.0.0.1:8080`. Only local HTTP server is supported. In main mode, the package includes JSON automatically. On your server, check the `search` section in `settings.yml` and restart it after the change.

```yaml
use_default_settings: true
search:
  formats: [html, json]
```

A query to [SearXNG Search API](https://docs.searxng.org/dev/search_api.html) uses `/search?q=…&format=json` with a selection of Google, Bing, DuckDuckGo, Wikipedia and GitHub. HTTP 403 is possible when JSON is not available. Google may limit queries. A result labeled Bing or DuckDuckGo cannot be considered to come from Google. The separate former “Google in the browser” button opens the page manually and does not participate in automatic searches.

## Data and limits

- `web_search(query, max_results=5)` produces an array with the fields `title`, `url`, `content` and `engine`. Maximum 10 results, 500 characters per snippet. Duplicates with trackers and URL fragments are deleted. The app is limited to 10 search queries per rolling minute. One request can also be sent to the backup server.
- `web_fetch(url)` returns title, final URL and text. The general loader checks public addresses, DNS and each hop, assigns a verified IP to the connection, checks TLS and takes robots.txt into account. Third party MCP fetch does not fetch arbitrary URLs. A custom loader is used for both issuance sources. It does not run JavaScript, does not accept browser cookies, and does not bypass CAPTCHA. Regular HTTP(S) ports are available. Up to five simultaneous downloads, maximum 4 MB per response, four redirects, 15 seconds to read the page.
- When history is enabled, local SQLite stores up to 128 pages. Distribution from the cache is possible within 15 minutes. Overdue entries are deleted at the next entry. "Delete History" clears requests and cache, saving messages in chats. Third party processes can have their own logs.
- `research.fetchLimit` sets the page length in characters from 1,000 to 40,000, standard 12,000. `research.evidenceBudget` sets the approximate context limit from 256 to 8,000 tokens, standard 2,000. Three characters per token are used for calculation with an additional limitation on the model context.
- Normal mode schedules two queries and reads three pages. If there are not enough fragments, he reads up to two more. Deep mode schedules three queries and reads up to five pages. Texts are ranked based on word matches, taking into account the type of source, language and variety of sites.
- In local search mode, Ollama retrieves only the question, fragments and answer rules without tools. Numbers from the structured response are compared with the URLs of the pages read that were included in the context. The draft is not broadcast until it is reviewed. `NO_DATA` means insufficient support or unusable links or response structure. `BLOCKED: search failed` means no usable fragments. Checking the URL does not prove the truth of the statements.
- To work without transferring fragments to cloud models, choose local Ollama. When you explicitly select an external model provider, the query and selected text are processed by that provider. External models are not required to support the Ollama JSON schema.

## Check

```powershell
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
.\BUILD_STUDIO.ps1 -LocalSearch
```

For a separate post-build network test, run `node scripts/check-local-search.mjs`. It checks page reads and backup MCP against a public request for Ollama. A time base is used, the script does not call the model.

The Windows build is written to `desktop/release-search`. Details of the tests are in [TEST-RESULTS.md](TEST-RESULTS.md).
