# Как продолжить работу над Mellorin

Основная ветка — `app`. [Перенос календаря и списков](https://github.com/Uzalov-Gamid/Mellorin/pull/87) уже в ней. Прежняя версия для Obsidian сохранена в [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0). У самостоятельного приложения своя база SQLite. Для разработки не требуются личные заметки или учётные записи.

## Проверить состояние после перерыва

```sh
git status -sb
git fetch origin
git log -3 --oneline --decorate
gh pr view 90 --json state,isDraft,baseRefName,headRefName,headRefOid,url
gh issue view 88
gh pr checks 90
```

Если есть локальные изменения, сначала проверить `git diff` и `git diff --cached`. Сохранить свою работу до переключения ветки. Пока [PR 90](https://github.com/Uzalov-Gamid/Mellorin/pull/90) открыт, разработка идёт в `feat/desktop-planner`. Для чистой копии перейти туда командой `git switch feat/desktop-planner`, затем `git pull --ff-only`. Если PR уже объединён, обновить `app` и открыть новую ветку от неё.

## Текущая задача

Статус проверок и конкретный следующий шаг хранит [№88](https://github.com/Uzalov-Gamid/Mellorin/issues/88). На исходном коммите `73dc892` первый совместный прогон Chrome выявил девять падений. Для сравнения всегда сверять хеш последнего прогона с вершиной ветки. Исправления отправлять в этот же PR небольшими коммитами вместе с тестами. После каждого проверенного этапа обновлять №88.

| Область | Где искать |
| --- | --- |
| [Окно и календарь №85](https://github.com/Uzalov-Gamid/Mellorin/issues/85) | `src/App.tsx`, `Grid.tsx`, `desktop.css`, `Panels.tsx`, `SidebarTasks.tsx`, `src-tauri/src/window_chrome.rs` |
| [Настройки №86](https://github.com/Uzalov-Gamid/Mellorin/issues/86) и карточка | `src/Preferences.tsx`, `model.ts`, `Editors.tsx`, `editorSchedule.tsx`, `e2e/settingsIntegration.spec.ts` |
| Предпросмотр без записи до подтверждения | `src/plannerPreview.ts`, `PlannerPanel.tsx`, `e2e/planDrag.spec.ts` |
| Перед выпуском | [Перенос](port.md), [план](roadmap.md), [дизайн](design.md), [возможности](calendar-status.md) |

## Короткая проверка

В новой копии установить зависимости через `npm ci`. Для работы над интерфейсом достаточно `npm run dev` и `npm run quick`. Playwright сам запускает локальный сервер, если он ещё не запущен. Для выборочного прогона на Mac с установленным Chrome выполнить, например,

```sh
MELLORIN_BROWSER=chrome npx playwright test e2e/settingsIntegration.spec.ts e2e/planDrag.spec.ts --workers=1
```

Перед объединением проверить `npm run format:check`, `npm run check`, `npm run test:large`, полный `npm run test:ui` и `MELLORIN_BROWSER=webkit npm run test:ui`. Для WebKit нужна однократная установка через `npx playwright install webkit`. После сборки запустить `npm run test:desktop` с изолированным тестовым профилем. Сверить CI для Windows, Linux и macOS. До обновления установленного приложения проверить резервную копию базы. Одобрение PR и выпуск приложения — разные действия.

[Авторизация №89](https://github.com/Uzalov-Gamid/Mellorin/issues/89) отложена до этапа интеграций. Обучение и генерация интерфейса следуют после календаря.
