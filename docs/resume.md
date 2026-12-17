# Как продолжить работу над Mellorin

Основная ветка — `app`. [Перенос календаря и списков](https://github.com/Uzalov-Gamid/Mellorin/pull/87) уже в ней. Прежняя версия для Obsidian сохранена в [v0.5.0](https://github.com/Uzalov-Gamid/Mellorin/releases/tag/v0.5.0). У самостоятельного приложения своя база SQLite. Для разработки не требуются личные заметки или учётные записи.

## Проверить состояние после перерыва

```sh
git status -sb
git fetch origin
git log -3 --oneline --decorate
gh pr list --base app
gh issue view 106
gh run list --limit 5
```

Если есть локальные изменения, сначала проверить `git diff` и `git diff --cached`. Сохранить свою работу до переключения ветки. Для открытого PR сверить хеш проверок с вершиной ветки и выполнить `gh pr checks`. После объединения обновить `app` через `git pull --ff-only` и открыть новую ветку от неё.

## Текущая задача

Для проверки [карточки после alpha.20](design.md#внешний-вид) выберите свободное время в тестовом календаре. Сразу введите название, вставьте несколько строк описания, задайте приоритет и второй слой. Сохраните запись и откройте её снова. Нажмите Backspace до входа в поле и проверьте название. Измените слой стрелками и отмените правку. Сверьте исходный слой, видимый период и фильтр календаря. Сценарии [редактора](../e2e/editorCard.spec.ts), [клавиатуры](../e2e/dialogMotion.spec.ts) и [приоритета](../e2e/priorityPicker.spec.ts) используют вымышленные данные.

Проверьте [подзадачи](design.md#подзадачи) в новой и сохранённой записи. Добавьте две строки через Enter и откройте одну из них. Измените время и слой. Нажмите «Готово», вернитесь к недописанному описанию и сохраните. Затем отделите подзадачу и найдите её снова через «Из списка». Проверьте прежний идентификатор, дочерние связи и колонки доски. [Сценарии карточки](../e2e/editorSubtasks.spec.ts) охватывают также отмену, вложенные черновики, поиск, повторы, узкое окно и правки из второго окна.

Выполните `npm run build` и `npm run test:desktop`. Проверка трижды запускает приложение в отдельном профиле. При первом запуске она создаёт пару задач, при втором отделяет подзадачу, при третьем возвращает связь через поиск. Проверяются фокус, высота описания, приоритет и слой. После каждого выхода проверяются содержимое записей и целостность SQLite.

В alpha.20 проверьте [медленные свайпы](https://github.com/Uzalov-Gamid/Mellorin/issues/106) в дне, неделе и нескольких днях на физическом трекпаде. Проведите двумя пальцами медленно в обе стороны с короткой паузой, измените направление в ходе движения и сделайте быстрый жест сразу следом. Сравните дату в заголовке, полосу на весь день и сетку часов. Автоматические сценарии находятся в `e2e/slowPan.spec.ts`.

На тестовых задачах проверьте [память выбора отдельного повтора](https://github.com/Uzalov-Gamid/Mellorin/issues/120) после перезапуска и [корзину](https://github.com/Uzalov-Gamid/Mellorin/issues/119) после переноса и удаления в каждом из трёх режимов. Проверки лежат в `e2e/occurrenceScopeMemory.spec.ts`, `e2e/trash*.spec.ts` и `tests/trash*.test.ts`. При откате на alpha.19 используйте сохранённую до миграции базу версии 2. Восстановление полной копии замещает текущее содержимое вместе с корзиной.

В alpha.17 проверьте [перенос повторов](https://github.com/Uzalov-Gamid/Mellorin/issues/118) по [таблице](calendar-status.md#как-сдвинуть-повтор). Для регрессий используйте `e2e/recurrenceDrag.spec.ts`, `e2e/scopeTimes.spec.ts`, `tests/extraSplit.test.ts` и `tests/tools.test.ts`. При проверке светло-синей палитры alpha.19 откройте редактор у обоих краёв сетки. В `e2e/dialogMotion.spec.ts` проверяются ввод во время анимации и два способа её отключить.

В alpha.16 реализованы [быстрые действия задачи](https://github.com/Uzalov-Gamid/Mellorin/issues/110). Проверьте два ряда кнопок, выбор тегов, перенос по колонкам и единственный запрос области повтора. Сценарии лежат в `e2e/quickMenu.spec.ts`, `e2e/priorityAlignment.spec.ts`, `e2e/priorityPicker.spec.ts`, `e2e/taskMoveMenu.spec.ts` и `e2e/toolsParity.spec.ts`. При проверке истории завершённых дней прогоните также `tests/taskMoveMenu.test.ts`.

Проверьте также [панель календаря](https://github.com/Uzalov-Gamid/Mellorin/issues/109) и [границу строки «Весь день»](https://github.com/Uzalov-Gamid/Mellorin/issues/117). В правой группе стрелок кружок возвращает на сегодня, клавиша N открывает новую задачу. Измените высоту строки в обе стороны рядом с завершённой и фоновой задачами. Проверьте ровную заливку на дисплее Mac.

Далее — [виды списка и колонки](https://github.com/Uzalov-Gamid/Mellorin/issues/111), [настройки и отсчёты](https://github.com/Uzalov-Gamid/Mellorin/issues/112), затем [стресс-тест](stress-test.md) по [карте действий](ticktick-audit.md). Отдельно проверить [задержку первого кадра](https://github.com/Uzalov-Gamid/Mellorin/issues/106) при перемещении по дням на физическом трекпаде. Три слоя и независимая SQLite сохраняются.

## Регрессии прошлых версий

В alpha.13 проверьте, что при прокрутке до нижнего края можно открыть задачу в 23:59. Для изменений свайпов из alpha.12 [№104](https://github.com/Uzalov-Gamid/Mellorin/issues/104) проверьте серию коротких свайпов двумя пальцами в одну сторону и сразу обратно, медленное движение и диагональную прокрутку. Перейдите из недели в «Несколько дней», сравните ощущения на физическом трекпаде, закройте окно сразу после жеста и проверьте дату при запуске. Программные события проверяют распознавание, анимацию и сохранение позиции в `e2e/scale.spec.ts`, `e2e/viewportGestures.spec.ts` и `scripts/desktop-page.mjs`.

Для функций alpha.11 проверьте [жесты и изменение интервала](https://github.com/Uzalov-Gamid/Mellorin/issues/99) на физическом трекпаде, [управление списками](https://github.com/Uzalov-Gamid/Mellorin/issues/100) в двух окнах с синтетическими задачами, [статус выполнения](https://github.com/Uzalov-Gamid/Mellorin/issues/101) и [горячие клавиши слоёв](https://github.com/Uzalov-Gamid/Mellorin/issues/102). Примеры в `e2e/scale.spec.ts`, `e2e/listRemoval.spec.ts`, `e2e/sidebarSettings.spec.ts`, `e2e/editorColors.spec.ts` и `e2e/layerShortcuts.spec.ts`. При изменении настроек проверяйте схему резервной копии и восстановление прежних данных. Дальнейшие сценарии собраны в [обзоре настроек и навигации](interaction-reference.md).

## Предыдущие изменения

[Оболочка и планировщик](https://github.com/Uzalov-Gamid/Mellorin/pull/90) вошли в `app`. [№91](https://github.com/Uzalov-Gamid/Mellorin/issues/91) охватывает ширину дней и цвет карточек. Сценарии для повторной проверки находятся в `e2e/weekWidth.spec.ts` и `e2e/editorColors.spec.ts`. При изменении интерфейса обновить иллюстрации на демонстрационных данных.

[№93](https://github.com/Uzalov-Gamid/Mellorin/issues/93) охватывает часы, отметку выполнения и отключение рамок. В alpha.8 флаг `TIME_BLOCKS_ENABLED` в `src/features.ts` выключен. Для проверки взять старую синтетическую копию с рамками. В сетке должны остаться задачи, в перерыве должно быть можно назначить дело. В полной копии после экспорта должны сохраниться исходные рамки.

В [№95](https://github.com/Uzalov-Gamid/Mellorin/issues/95) проверяем меню, выборы в диалогах и сохранность черновика после Esc. Для воспроизведения запустить `e2e/dropdowns.spec.ts`. При добавлении нового поля использовать `AppSelect` или `SuggestInput` и проверить и мышь, и клавиатуру.

| Область | Где искать |
| --- | --- |
| [Окно и календарь №85](https://github.com/Uzalov-Gamid/Mellorin/issues/85) | `src/App.tsx`, `Grid.tsx`, `desktop.css`, `Panels.tsx`, `SidebarTasks.tsx`, `src-tauri/src/window_chrome.rs` |
| [Настройки №86](https://github.com/Uzalov-Gamid/Mellorin/issues/86) и карточка | `src/Preferences.tsx`, `model.ts`, `Editors.tsx`, `editorSchedule.tsx`, `e2e/settingsIntegration.spec.ts` |
| Подзадачи и общее сохранение | `src/editorSubtasks.tsx`, `src/useSubtasks.ts`, `src/editorChanges.ts`, `tests/editorChanges.test.ts`, `e2e/editorSubtasks.spec.ts` |
| Предпросмотр без записи до подтверждения | `src/plannerPreview.ts`, `PlannerPanel.tsx`, `e2e/planDrag.spec.ts` |
| Перед выпуском | [Перенос](port.md), [план](roadmap.md), [дизайн](design.md), [возможности](calendar-status.md) |

## Короткая проверка

В новой копии установить зависимости через `npm ci`. Для работы над интерфейсом достаточно `npm run dev` и `npm run quick`. Playwright сам запускает локальный сервер, если он ещё не запущен. Для выборочного прогона на Mac с установленным Chrome выполнить, например,

```sh
MELLORIN_BROWSER=chrome npx playwright test e2e/settingsIntegration.spec.ts e2e/planDrag.spec.ts --workers=1
```

Перед объединением проверить `npm run format:check`, `npm run check`, `npm run test:large`, полный `npm run test:ui` и `MELLORIN_BROWSER=webkit npm run test:ui`. Для WebKit нужна однократная установка через `npx playwright install webkit`. После сборки запустить `npm run test:desktop` с изолированным тестовым профилем. Сверить CI для Windows, Linux и macOS. До обновления установленного приложения проверить резервную копию базы. Одобрение PR и выпуск приложения — разные действия.

[Авторизация №89](https://github.com/Uzalov-Gamid/Mellorin/issues/89) отложена до этапа интеграций. Обучение и генерация интерфейса следуют после календаря.
