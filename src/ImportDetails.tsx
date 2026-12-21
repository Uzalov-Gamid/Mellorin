import { useState } from 'react'
import { AppSelect } from './AppSelect'
import { inDeviceTime, type Snapshot, type Task } from './model'
import { meetingFor, meetingName } from './meeting'
import type { ImportPreview, importSource } from './imports'
import { useText } from './ui'

type Props = {
  data: Snapshot
  preview: ImportPreview
  plan: ReturnType<typeof importSource>
  destination: string
  choose: (list: string) => void
  duplicates: boolean
  include: (value: boolean) => void
}

export function ImportDetails({ data, preview, plan, destination, choose, duplicates, include }: Props) {
  const { t, time, ru, format } = useText()
  const [limit, setLimit] = useState(50)
  const isCalendar = preview.kind === 'ics'
  const list = data.lists.find((row) => row.id === plan.defaultList)
  const initial = list?.title ?? t('New list', 'Новый список') + ' · ' + preview.name
  const lines = preview.duplicateLines
  const repeated = lines?.size && !duplicates ? preview.items.filter((item) => lines.has(item.id)) : []
  const skipped = preview.skipped + repeated.length
  const notAdded = plan.existing + skipped
  const labels = {
    date: t('Invalid date', 'Неверная дата'),
    duplicate: t('Duplicate', 'Дубликат'),
    invalid: t('Unsupported entry', 'Неподдерживаемая запись'),
    cancelled: t('Cancelled', 'Отменено'),
  }
  function lineLabel(line?: number) {
    return line ? t('Line ', 'Строка ') + line : undefined
  }
  function entry(task: Task, reason?: string) {
    const { date, start } =
      task.timeZone && task.date && task.start !== null
        ? inDeviceTime(task.date, task.start, task.timeZone)
        : task
    const meeting = meetingFor(task, false, ru)
    const details = [
      lineLabel(preview.lines?.get(task.id)),
      date && format(date, { day: 'numeric', month: 'short', year: 'numeric' }),
      start !== null && time(start),
      task.rule && t('Repeats', 'Повтор'),
      task.reminder &&
        t('Reminder', 'Напоминание') +
          (task.remindBefore ? ' −' + task.remindBefore + t(' min', ' мин') : ''),
      meeting?.links.map((link) => meetingName(link, ru)).join(', '),
    ]
      .filter(Boolean)
      .join(' · ')
    const label =
      reason ??
      (task.done
        ? t('Completed', 'Выполнено')
        : task.kind === 'event'
          ? t('Event', 'Событие')
          : task.kind === 'note'
            ? t('Note', 'Заметка')
            : t('Task', 'Задача'))
    return (
      <div key={task.id}>
        <span>
          <b>{meeting?.title ?? task.title}</b>
          {details && <p className="hint">{details}</p>}
        </span>
        <small>{label}</small>
      </div>
    )
  }
  return (
    <section className="backup-review">
      <b>{preview.name}</b>
      <p className="hint import-counts">
        <span>
          {t('To add', 'К добавлению')} {plan.added}
        </span>{' '}
        ·{' '}
        <span>
          {t('Already imported', 'Уже добавлено')} {plan.existing}
        </span>{' '}
        ·{' '}
        <span>
          {t('Skipped', 'Пропущено')} {skipped}
        </span>
      </p>
      {!!plan.added && (
        <>
          <h3>{t('Destination', 'Куда добавить')}</h3>
          <div className="import-target">
            <span>
              <b>{t('List', 'Список')}</b>
              <p className="hint">
                {isCalendar
                  ? t('Times shown in ', 'Часовой пояс ') +
                    Intl.DateTimeFormat().resolvedOptions().timeZone
                  : t('Text inside code blocks is ignored.', 'Строки в блоках кода пропускаются.')}
              </p>
            </span>
            <AppSelect
              aria-label={t('Destination list', 'Список для импорта')}
              value={destination}
              onValueChange={choose}
            >
              <option value="" disabled={list?.archived}>
                {initial}
              </option>
              {data.lists
                .filter((row) => !row.archived && row.id !== list?.id)
                .map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.title}
                  </option>
                ))}
            </AppSelect>
          </div>
        </>
      )}
      {!!lines?.size && (
        <label className="import-duplicates">
          {t('Include duplicate lines', 'Включить повторяющиеся строки')} · {lines.size}
          <span className="pref-toggle">
            <input
              type="checkbox"
              role="switch"
              checked={duplicates}
              onChange={(e) => include(e.target.checked)}
            />
            <span aria-hidden="true" />
          </span>
        </label>
      )}
      {!!plan.added && (
        <>
          <h3>
            {t('New items', 'Новые записи')} · {plan.added}
          </h3>
          {plan.extra.slice(0, limit).map((task) => entry(task))}
        </>
      )}
      {!!notAdded && (
        <>
          <h3>
            {t('Not added', 'Не добавятся')} · {notAdded}
          </h3>
          {plan.already
            .slice(0, limit)
            .map((task) => entry(task, t('Already imported', 'Уже добавлено')))}
          {repeated.slice(0, limit).map((task) => entry(task, t('Duplicate line', 'Повтор строки')))}
          {preview.issues.slice(0, limit).map((issue, i) => (
            <div key={i}>
              <span>
                <b>
                  {meetingFor({ title: issue.title, kind: 'task', notes: '' }, false, ru)?.title ||
                    issue.title ||
                    t('Untitled', 'Без названия')}
                </b>
                {issue.line && <p className="hint">{lineLabel(issue.line)}</p>}
              </span>
              <small>{labels[issue.reason]}</small>
            </div>
          ))}
        </>
      )}
      {Math.max(plan.added, plan.already.length, repeated.length, preview.issues.length) > limit && (
        <button className="plain" onClick={() => setLimit((n) => n + 50)}>
          {t('Show more', 'Показать ещё')}
        </button>
      )}
      <p className="hint">
        {isCalendar
          ? t(
              'This import won’t send a reply. Existing calendar entries stay unchanged.',
              'Импорт не отправляет ответ. Существующие записи не изменятся.',
            )
          : t(
              'The source file and existing tasks stay unchanged.',
              'Исходный файл и уже добавленные задачи не изменятся.',
            )}
      </p>
    </section>
  )
}
