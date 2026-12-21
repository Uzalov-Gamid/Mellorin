import { useEffect, useState } from 'react'
import { ChevronRight, History } from 'lucide-react'
import { TIME_BLOCKS_ENABLED } from './features'
import { useText } from './ui'
import { listCopies, type BackupReview } from './recovery'
import './backupReview.css'

export function SafetyCopies({ busy, preview }: { busy: boolean; preview: (name: string) => void }) {
  const { t, lang } = useText()
  const [copies, setCopies] = useState<string[] | null>([])
  useEffect(() => {
    let alive = true
    listCopies().then(
      (items) => alive && setCopies(items),
      () => alive && setCopies(null),
    )
    return () => {
      alive = false
    }
  }, [])
  if (!copies)
    return (
      <p className="hint">
        {t('Could not load safety copies.', 'Не удалось прочитать список страховочных копий.')}
      </p>
    )
  if (!copies.length) return null
  return (
    <details className="safety-copies">
      <summary>
        {t('Before previous restores', 'Перед восстановлением')} · {copies.length}
      </summary>
      <p className="hint">
        {t('Select a local safety copy to review it.', 'Выберите страховочную копию для просмотра.')}
      </p>
      {copies.map((name) => (
        <button
          key={name}
          disabled={busy}
          className="plain"
          aria-description={name}
          onClick={() => preview(name)}
        >
          <History size={15} />
          {new Date(parseInt(name, 10)).toLocaleString(lang, {
            dateStyle: 'medium',
            timeStyle: 'medium',
          })}
          <ChevronRight size={14} />
        </button>
      ))}
    </details>
  )
}

export function BackupContents({ item, demo }: { item: BackupReview; demo: boolean }) {
  const { t, lang } = useText()
  const { calendar, file, version, savedAt } = item
  const { tasks, lists, blocks, templates, trash, sources, journal, sessions } = calendar
  const count = (field: 'event' | 'note' | 'task') => tasks.filter((row) => row.kind === field).length
  const entries = [
    [
      t('Calendar', 'Календарь'),
      [
        t('Entries', 'Записи') + ' ' + tasks.length,
        t('Lists', 'Списки') + ' ' + lists.length,
        t('Tasks', 'Задачи') + ' ' + count('task'),
        t('Events', 'События') + ' ' + count('event'),
        t('Notes', 'Заметки') + ' ' + count('note'),
        t('Recurring series', 'Серии') + ' ' + tasks.filter((row) => row.rule).length,
        ...(TIME_BLOCKS_ENABLED ? [t('Blocks', 'Блоки') + ' ' + blocks.length] : []),
      ].join(' · '),
    ],
    [
      t('Related data', 'Связанные записи'),
      [
        t('Subtasks', 'Подзадачи') + ' ' + tasks.filter((row) => row.parent).length,
        t('Templates', 'Шаблоны') + ' ' + templates.length,
        t('Sources', 'Источники') + ' ' + sources.length,
        t('Trash', 'Корзина') + ' ' + trash.length,
      ].join(' · '),
    ],
    [
      t('Preferences and history', 'Настройки и история'),
      [
        t('Calendar settings', 'Настройки календаря'),
        t('Daily plans', 'Планы дня') + ' ' + journal.length,
        t('Focus sessions', 'Сеансы фокуса') + ' ' + sessions.length,
      ].join(' · '),
    ],
  ]
  return (
    <section className="backup-review">
      <p className="hint">
        {file} · {t('Backup version', 'Версия копии')} {version}
        {savedAt && (
          <>
            {' '}
            · {t('Saved', 'Сохранено')}{' '}
            {new Date(savedAt).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })}
          </>
        )}
      </p>
      <h3>{t('Backup contents', 'Содержимое копии')}</h3>
      {entries.map(([label, caption]) => (
        <div key={label}>
          <span>
            <b>{label}</b>
            <p className="hint">{caption}</p>
          </span>
          <small>{t('Verified', 'Проверено')}</small>
        </div>
      ))}
      <h3>{t('Before replacing your calendar', 'Перед заменой календаря')}</h3>
      {!demo && (
        <div>
          <span>
            <b>{t('Save the current calendar separately', 'Сохранить текущий календарь отдельно')}</b>
            <p className="hint">
              {t(
                'Mellorin will create a safety copy first. If that fails, the restore stops.',
                'Mellorin сначала сохранит страховочную копию. При ошибке восстановление остановится.',
              )}
            </p>
          </span>
          <small>{t('Required', 'Обязательно')}</small>
        </div>
      )}
      <div>
        <span>
          <b>
            {demo
              ? t('Replace the example week', 'Заменить пример недели')
              : t('Replace all calendar data', 'Заменить все данные календаря')}
          </b>
          <p className="hint">
            {demo
              ? t('Changes here are temporary.', 'Изменения здесь временные.')
              : t(
                  'Later edits will only be available in the safety copy. Mail and your account stay unchanged.',
                  'Более поздние изменения останутся только в страховочной копии. Почта и профиль не изменятся.',
                )}
          </p>
        </span>
      </div>
    </section>
  )
}
