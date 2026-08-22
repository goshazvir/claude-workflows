# claude-workflows

Коллекция команд и Dynamic Workflows для Claude Code. Каждая команда/воркфлоу — в своей папке.

## Структура папки команды

Каждая папка содержит полный комплект одной команды:

| Файл | Что это |
|------|---------|
| `<name>.md` | Slash-команда: кладётся в `~/.claude/commands/` → становится `/<name>` |
| `<name>-prompt.md` | Тот же промпт в чистом виде — вставляется в чат вручную |
| `<name>-workflow.md` | Полная спецификация: схема взаимодействий, дословные промпты ролей, Workflow-скрипт |
| `<workflow-name>.js` | Исполняемый Dynamic Workflow: кладётся в `~/.claude/workflows/` → вызывается по `meta.name` |

## Команды

- **[product-team](product-team/)** — виртуальная продуктовая команда из 9 ролей
  (Director → CTO → BA → Designer → Frontend/Backend → Principal → QA → PO)
  через Dynamic Workflows: TDD, worktree+PR, ревью- и баг-циклы.

## Установка команды на машину

```bash
cp product-team/team.md ~/.claude/commands/team.md              # появится /team
cp product-team/product-team.js ~/.claude/workflows/product-team.js  # зарегистрирует воркфлоу product-team
```
