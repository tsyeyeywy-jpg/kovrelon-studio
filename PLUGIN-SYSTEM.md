# Plugins for local models

The **Plugins** section opens the built-in directory. The search works by name and description. The kit includes `line-editor` for cleaning and sorting lists, `json-format` and `word-count`.

## How to run

1. Select the plugin, check the version, rights and list of operations, click **Install** and confirm.
2. Enable the plugin separately. In chat, select the local model with tools and enable tools. Write `/plugin line-editor Удали повторяющиеся строки и отсортируй список` and add the original lines.
3. Check the request in the card. The plugin only receives explicitly passed text. Each call requires confirmation.
4. After updating, check the new version and re-enable the plugin. **Rollback** restores one previous version and disables the plugin. **Delete** deletes both local versions after confirmation.

## API package 1

```json
{
  "api": 1,
  "id": "line-numbers",
  "version": "1.0.0",
  "description": "Пронумеровать строки",
  "permissions": ["text:input"],
  "dependencies": [],
  "operations": ["number"]
}
```

From the **Custom Source** menu, select JSON or paste it as text. Enter the strong name of the approved source and the SHA-256 of the exact UTF-8 text. Line breaks and trailing hyphens matter. To test a local file without a BOM, use `Get-FileHash -Algorithm SHA256 -LiteralPath .\line-numbers.json`. Check the checksum with the one received separately from the publisher. A self-calculated hash confirms integrity, but not origin.

The catalog is included in the assembly. For your own source, manual import is used. Built-in package names are reserved. To update an external package, re-import with the same source, same id and higher version. There are no remote repositories or automatic updates.

| Field | Limit |
| --- | --- |
| id | 2–32 characters, starts with a lowercase Latin letter, then numbers and hyphens are also acceptable |
| version | Three numeric components |
| permissions | Only `text:input` |
| dependencies | Up to 8 objects of the form `{"id":"line-editor","version":"1.1.0"}`. Need accurate versions and no loops |
| operations | 1–6 operations from `trim`, `deduplicate`, `sort`, `number`, `json`, `uppercase`, `lowercase`, `count` |

Input - object `{"text":"строка"}`, limit 16000 characters. The API does not have a JavaScript loader, network requests, executable installation scripts, disk access, or system calls. The interpreter is limited to a list of transformations and runs inside the server. Call errors are handled in the tool loop. There is no separate process for plugins.

The `plugins-v1.json` store contains active and previous packages, hashes, statuses and 128 audit events. It is updated through a temporary file and rename after checking the packages. If the API version is incompatible, the hash is incorrect, or the dependencies are broken, the replacement is rejected. The repository read failure is blocked by the plugin manager until the file is fixed. The rest of the interface can work.
