<p align="center">
  <img src="docs/assets/icon.png" alt="Kovrelon Studio" width="88" height="88">
</p>

<h1 align="center">Kovrelon Studio</h1>

[Веб-поиск для Ollama без API-ключей](LOCAL-WEB-SEARCH.md) · Включается отдельно в чате. Использует локальный SearXNG и резервный free-search-mcp через uvx.

<p align="center">
  Локальная среда для работы с моделями Ollama на Windows.<br>
  Чаты, код, проекты, медиа и Computer Use остаются на вашем компьютере.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0--rc.3-f59e0b" alt="version">
  <img src="https://img.shields.io/badge/license-MIT-22c55e" alt="license">
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-0ea5e9" alt="platform">
  <img src="https://img.shields.io/badge/runtime-Ollama-111827" alt="Ollama">
</p>

<p align="center">
  <a href="docs/INSTALL.md">Установка</a> ·
  <a href="docs/README.md">Документация</a> ·
  <a href="CHANGELOG.md">Изменения</a> ·
  <a href="docs/KNOWN_LIMITATIONS.md">Ограничения</a>
</p>

![Главный экран Kovrelon Studio](docs/assets/studio-home.png)

**Версия 1.0.0-rc.3 для Windows** · [Сборка с модулем Rust и примеры команд](docs/STUDIO.md) · [Учёба и тесты](docs/assets/studio-tests.png) · [План](docs/assets/studio-plan.png)

Для полной настольной версии используйте `BUILD_STUDIO.ps1`. В ней доступны управление выбранным окном, локальные тесты из файлов и запуск проверок проекта.

## Возможности

| Раздел | Что умеет |
|---|---|
| Чат | История, Markdown, формулы, код, изображения, документы |
| Модели | Список Ollama, скачивание, загрузка и выгрузка из памяти |
| Проекты | Несколько папок, редактор, поиск, правки с diff и откатом |
| Computer Use | Открыть программу или сайт, напечатать текст, прокрутить страницу |
| Учёба и тесты | На Урок, Всеосвіта, собственные ссылки, самопроверка из файла |
| Навыки | Встроенные и свои навыки, проверка без побочных действий |
| Медиа | Видео, кадры, аудио, транскрипция через whisper.cpp |
| Performance Lab | nvidia-smi, бенчмарки моделей, логи кадров |

Сервер слушает только `127.0.0.1`. Модели Ollama в репозиторий не входят.

## Быстрый старт

Нужны Windows 10/11, [Node.js 22+](https://nodejs.org) и [Ollama](https://ollama.com/download).

```bat
git clone https://github.com/tsyeyeywy-jpg/kovrelon-studio.git
cd kovrelon-studio
INSTALL_KOVRELON.cmd
START_KOVRELON.cmd
```

Откроется `http://127.0.0.1:3210`. Остановка: `STOP_KOVRELON.cmd`.

Подробности: [установка](docs/INSTALL.md), [настройка](docs/CONFIGURATION.md), [если не запускается](docs/TROUBLESHOOTING.md).

## Структура репозитория

```text
server/          локальный сервер Fastify
web/             интерфейс React
desktop/         приложение Electron для Windows
docs/            руководства пользователя и разработчика
docs/reports/    отчёты, замеры и ТЗ
licenses/        лицензии сторонних пакетов и шрифтов
scripts/         установка, манифест, очистка
```

В корне остаются только файлы запуска, лицензии и описание проекта.

## Разработка

```bat
INSTALL_KOVRELON.cmd --dev
npm run build
npm test
```

Правила для изменений: [CONTRIBUTING.md](CONTRIBUTING.md).

## Лицензия

Kovrelon Studio распространяется по лицензии [MIT](LICENSE).

- [NOTICE](NOTICE) — copyright и что не входит в поставку
- [licenses/THIRD_PARTY.md](licenses/THIRD_PARTY.md) — пакеты npm
- [licenses/DejaVu.txt](licenses/DejaVu.txt) — шрифты DejaVu для PDF

Модели Ollama распространяются по своим лицензиям.

## English

Kovrelon Studio is a local-first Windows workspace for Ollama. It includes chat, projects, media, skills, and Computer Use. The server binds to localhost. Install with `INSTALL_KOVRELON.cmd` and start with `START_KOVRELON.cmd`. Licensed under MIT.
