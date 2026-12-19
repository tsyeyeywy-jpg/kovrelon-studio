<p align="center"><img src="docs/assets/icon.png" alt="Kovrelon Studio" width="80"></p>
<h1 align="center">Kovrelon Studio</h1>
<p align="center">Локальная среда для Ollama на Windows. Общайтесь с моделями, работайте с проектами и управляйте компьютером с явным контролем доступа.</p>
<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0--rc.3-8055e9" alt="Версия 1.0.0-rc.3">
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11-1486ad" alt="Windows 10 и 11">
  <img src="https://img.shields.io/badge/license-MIT-37a879" alt="MIT">
  <img src="https://img.shields.io/badge/models-Ollama-373a4a" alt="Ollama">
</p>
<p align="center"><a href="#быстрый-старт">Быстрый старт</a> · <a href="docs/README.md">Документация</a> · <a href="TEST_REPORT.md">Проверки</a> · <a href="KNOWN_ISSUES.md">Ограничения</a></p>

![Чат Kovrelon Studio](docs/assets/studio-chat-current.png)

## Возможности

| Раздел | Что умеет |
| --- | --- |
| Чат | Локальные модели, Markdown, код, документы, изображения и история |
| Проекты | Файлы, поиск, правки с подтверждением и проверка команд |
| Computer Use | Наблюдение за окнами, просмотр действий, управление доступом, пауза и остановка |
| Поиск | Чтение страниц, источники, проверка дат и резервные провайдеры |
| Дополнительно | Навыки, медиа, MCP и Performance Lab |

### Computer Use

![Рабочая область Computer Use](docs/assets/studio-computer-current.png)

Задача запускается с выбранным уровнем доступа. Рабочая область показывает состояние подключения и ход выполнения. Операции с файлами и рабочим столом требуют соответствующих разрешений.

## Быстрый старт

Нужны Windows 10/11, [Node.js 22+](https://nodejs.org) и [Ollama](https://ollama.com/download). Модели скачиваются отдельно.

```powershell
git clone https://github.com/tsyeyeywy-jpg/kovrelon-studio.git
Set-Location kovrelon-studio
.\INSTALL_KOVRELON.cmd
.\START_KOVRELON.cmd
```

Откройте `http://127.0.0.1:3210`. Для остановки используйте `.\STOP_KOVRELON.cmd`. Настольную версию можно собрать командой `.\BUILD_STUDIO.ps1 -Reliability`. Инструкции по установке и настройке находятся в [документации](docs/README.md).

## Разработка и проверка

```powershell
.\INSTALL_KOVRELON.cmd --dev
npm run typecheck
npm test
npm run build
```

Последняя локальная проверка прошла 457 серверных, 20 клиентских и 8 интеграционных тестов с Ollama. Условия и границы проверок описаны в [TEST_REPORT.md](TEST_REPORT.md). Для интеграционных тестов нужны установленные модели и переменные `NEXUS_TEST_MODEL` и `NEXUS_TEST_VISION_MODEL`.

## Документы

- [Архитектура](ARCHITECTURE.md) и [план развития](AGENT_ROADMAP.md)
- [Известные ограничения](KNOWN_ISSUES.md) и [история изменений](CHANGELOG.md)
- [Правила участия](CONTRIBUTING.md), [лицензия MIT](LICENSE) и [уведомления](NOTICE)

Kovrelon Studio работает с локальным сервером на `127.0.0.1`. Веб-поиск включается отдельно. Установщик Windows пока не подписан, а живое чтение результатов Google может потребовать проверки пользователя.

## English

Kovrelon Studio is a local Windows workspace for Ollama with chat, projects, web research and permission-controlled Computer Use. See the [installation guide](docs/INSTALL.md) and [test report](TEST_REPORT.md). Licensed under MIT.
