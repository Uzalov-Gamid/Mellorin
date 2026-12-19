import { useMemo } from 'react'
import { AppSelect } from './AppSelect'
import { listColor } from './colors'
import { listLabel } from './editorModel'
import { sectionsForList } from './lists'
import type { Fields, List } from './model'
import { useText } from './ui'

export function TaskLocation({
  lists,
  original,
  fields,
  patch,
}: {
  lists: List[]
  original?: string
  fields: Fields
  patch: (change: Partial<Fields>) => void
}) {
  const { t, ru } = useText()
  const available = useMemo(
    () => lists.filter((l) => !l.archived || l.id === original),
    [lists, original],
  )
  const options = useMemo(
    () =>
      new Map(
        available.map((l) => [
          l.id,
          sectionsForList(l, ru).map((s) => ({ value: s.id, label: s.title })),
        ]),
      ),
    [available, ru],
  )
  const list = available.find((l) => l.id === fields.list)
  const columns = options.get(fields.list)
  const column = fields.section ? columns?.find((c) => c.value === fields.section) : columns?.[0]
  const name = list ? listLabel(list) : t('Choose a list', 'Выберите список')
  const missing = list && !column
  const suffix = missing
    ? t('Choose a column', 'Выберите колонку')
    : column?.value
      ? column.label
      : undefined
  function choose(next: string, value?: string) {
    const section = value || undefined
    if (fields.list !== next) patch({ list: next, section, parent: undefined, rank: undefined })
    else if (fields.section !== section) patch({ section, rank: undefined })
  }
  return (
    <AppSelect
      className="editor-list-choice"
      searchLabels={[t('Find a list', 'Найти список'), t('No matching lists', 'Списки не найдены')]}
      aria-label={t('List', 'Список')}
      aria-description={suffix}
      title={suffix ? name + ' › ' + suffix : name}
      value={missing ? '' : fields.list}
      suffix={suffix}
      onValueChange={choose}
      submenu={
        available.some((l) => l.sections?.length)
          ? {
              label: t('Column', 'Колонка'),
              options,
              selected: column?.value,
              choose,
            }
          : undefined
      }
    >
      {(!list || missing) && (
        <option value={missing ? '' : fields.list} disabled>
          {name}
        </option>
      )}
      {available.map((l) => (
        <option key={l.id} value={l.id} data-color={listColor(l)}>
          {listLabel(l)}
        </option>
      ))}
    </AppSelect>
  )
}
