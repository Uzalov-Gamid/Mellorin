import { useState } from 'react'
import { Check } from 'lucide-react'
import { AppSelect } from './AppSelect'
import { displayTitle } from './meeting'
import type { List, Occurrence, Scope } from './model'
import type { BulkAction, SeriesScopes } from './toolsBulk'
import { useText } from './ui'

type Entry = { row: Occurrence; count: number; options: Scope[]; value: Scope }
type Props = {
  entries: Entry[]
  lists: List[]
  total: number
  action: BulkAction['kind']
  onChange: (update: SeriesScopes) => void
}

export function SeriesScopePicker({ entries, action, onChange, lists, total }: Props) {
  const { t, when, time } = useText()
  const [expanded, setExpanded] = useState(false)
  const [limit, setLimit] = useState(4)
  const labels: Record<Scope, string> = {
    one: t('Selected only', 'Только выбранные'),
    following: t('This and following', 'Этот и следующие'),
    all: t('Entire series', 'Вся серия'),
  }
  // A shared choice must be legal for every editable series. Never turn
  // "following" into "all" on a series whose first date was selected.
  const editable = entries.filter((e) => e.options.length > 1)
  const common =
    editable.length > 1
      ? editable[0].options.filter((option) => editable.every((e) => e.options.includes(option)))
      : []
  const shared = common.length > 1
  const mixed = editable.some((e) => e.value !== editable[0].value)
  const all = entries.filter((e) => e.value === 'all').length
  const following = entries.filter((e) => e.value === 'following').length
  const single = entries.reduce((n, e) => n + (e.value === 'one' ? e.count : 0), 0)
  const heading =
    editable.length === entries.length
      ? t('Apply to all series', 'Применить ко всем сериям')
      : t('Series with a choice', 'Серии с выбором повтора')
  const titles = new Set<string>()
  const duplicates = new Set<string>()
  for (const { row } of entries) {
    const title = displayTitle(row)
    if (titles.has(title)) duplicates.add(title)
    titles.add(title)
  }
  function slot(row: Occurrence) {
    const list = duplicates.has(displayTitle(row))
      ? lists.find((l) => l.id === row.list)?.title
      : undefined
    return [
      when(row.date ?? row.original),
      row.start === null ? t('All day', 'Весь день') : time(row.start),
      list,
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const singleCount = total - entries.reduce((sum, e) => sum + e.count, 0)
  const broadDelete = action === 'remove' && !!(all || following)
  const summary = [
    all && t('Entire series', 'Серий целиком') + ' · ' + all,
    following && t('From selected date', 'С выбранной даты') + ' · ' + following,
    single && t('Selected occurrences', 'Отдельных повторов') + ' · ' + single,
    singleCount && t('Other selected items', 'Остальных записей') + ' · ' + singleCount,
  ]
    .filter(Boolean)
    .join('   /   ')
  return (
    <>
      {shared ? (
        <>
          <h4>
            {heading} · {editable.length}
            {mixed && <span>{t('Mixed', 'Разные варианты')}</span>}
          </h4>
          <div className="segmented series-choices" role="group" aria-label={heading}>
            {common.map((option) => {
              const active = !mixed && editable[0].value === option
              return (
                <button
                  key={option}
                  type="button"
                  aria-pressed={active}
                  className={active ? 'on' : ''}
                  onClick={() =>
                    onChange(Object.fromEntries(editable.map(({ row }) => [row.id, option])))
                  }
                >
                  {active && <Check size={13} aria-hidden />}
                  {labels[option]}
                </button>
              )
            })}
          </div>
        </>
      ) : (
        <h4>
          {action === 'duplicate'
            ? t('Which occurrences should be copied?', 'Какие повторы скопировать?')
            : action === 'remove'
              ? t('Which occurrences should be deleted?', 'Какие повторы удалить?')
              : t('Which occurrences should change?', 'Какие повторы изменить?')}
        </h4>
      )}
      {(shared || broadDelete) && (
        <p className="series-impact" role="status" data-danger={broadDelete}>
          {summary}
          {broadDelete && (
            <span>
              {t(
                'Dates outside this view can also move to Trash.',
                'В корзину могут попасть и повторы за пределами этого экрана.',
              )}
            </span>
          )}
        </p>
      )}
      {shared && (
        <button
          className="plain series-review"
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {t('Review individual series', 'Выбрать отдельно для каждой серии')}
        </button>
      )}
      {(!shared || expanded) && (
        <>
          {entries.slice(0, shared ? limit : entries.length).map(({ row, options, value, count }) => (
            <label key={row.id}>
              <span>
                {displayTitle(row)}
                <small>
                  {slot(row)}
                  {count > 1 ? ' +' + (count - 1) : ''}
                </small>
              </span>
              <AppSelect
                aria-label={
                  t('Scope for ', 'Повторы · ') +
                  displayTitle(row) +
                  (duplicates.has(displayTitle(row)) ? ' · ' + slot(row) : '')
                }
                value={value}
                onValueChange={(next) => onChange({ [row.id]: next as Scope })}
              >
                {options.map((s) => (
                  <option key={s} value={s}>
                    {labels[s]}
                  </option>
                ))}
              </AppSelect>
            </label>
          ))}
          {shared && limit < entries.length && (
            <button className="plain" type="button" onClick={() => setLimit(limit + 40)}>
              {t('Show more', 'Показать ещё')} · {entries.length - limit}
            </button>
          )}
        </>
      )}
    </>
  )
}
