# Skill extensions (0.8)

The extension is a single file `.json` or `.md` with instructions for the model and a list of tools it needs. The extension **does not contain code**: Kovrelon does not run anything from it. It only adds instructions to the request and allows the model to use the listed Kovrelon tools, which are already in the application.

## Installation
“Skills” → **Install extension** → select the file. Before installation Kovrelon shows:
- title, version, author and description;
- compatibility with your version of Kovrelon (`minAppVersion` / `maxAppVersion`); incompatible extension is not installed;
- requested permissions with check marks. You can remove any one. Permits that Kovrelon does not have are crossed out and not issued;
- warnings (for example, `run_command` was requested).

Nothing gets installed without clicking "Install". The extension itself cannot grant itself permissions: the server issues only those that you left checked, and only from the list of existing tools. Commands, deleting files and other dangerous actions still ask for confirmation every time they are called.

## JSON format
```json
{
  "format": "nexus-skill",
  "id": "shader-review",
  "name": "Ревью шейдеров",
  "version": "1.0.0",
  "author": "Ваше имя",
  "description": "Проверяет HLSL на типичные ошибки",
  "minAppVersion": "0.8.0",
  "permissions": ["read_file", "list_files", "search_files"],
  "instructions": "Ты проверяешь HLSL-шейдеры. Сначала прочитай файлы..."
}
```

## Markdown format
```markdown
---
format: nexus-skill
name: Ревью шейдеров
version: 1.0.0
author: Ваше имя
minAppVersion: 0.8.0
permissions: [read_file, list_files, search_files]
---
# Ревью шейдеров
Ты проверяешь HLSL-шейдеры...
```

The file without `format: nexus-skill` is also readable (like the old “skill-instruction”), but with a warning that the version and compatibility are not specified.

## Fields
| Field | Required | What does |
|---|---|---|
| `instructions` / text after `---` | yes | instructions for the model (up to 8000 characters) |
| `name`, `id` | no | Name; `id` is obtained from name if not specified |
| `version`, `author`, `description` | no | are shown during installation and in the list of skills |
| `permissions` (or `tools`, `allowed-tools`) | no | Kovrelon tool names from `docs/TOOLS.md` |
| `minAppVersion`, `maxAppVersion` | no | range of Kovrelon versions, possible `0.8.x` |

The extension text is data from the file author. Install extensions only from sources you trust.
