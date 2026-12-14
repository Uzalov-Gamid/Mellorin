import { Check, ChevronRight, Circle } from 'lucide-react'
import { listColor } from './colors'
import { listLabel } from './editorModel'
import { sectionResolver } from './lists'
import type { Occurrence, Snapshot } from './model'
import type { BulkAction } from './toolsBulk'
import { useText } from './ui'
import './taskMoveMenu.css'

type Move = Extract<BulkAction, { kind: 'list' }>

type Props = {
  data: Snapshot
  item: Occurrence
  listId?: string
  openList: (id: string) => void
  commit: (action: Move) => void
}

export function TaskMoveMenu({ data, item, listId, openList, commit }: Props) {
  const { t } = useText()
  const available = data.lists.filter((list) => !list.archived)
  const destination = available.find((list) => list.id === listId)
  const check = <Check aria-hidden="true" className="task-move-check" />
  if (listId && !destination?.sections?.length)
    return (
      <p role="alert">{t('These sections are no longer available.', 'Эти секции больше недоступны.')}</p>
    )
  if (destination?.sections?.length) {
    // Older cards without an explicit section live in the first column.
    const current = item.list === destination.id ? sectionResolver(destination)(item.section) : undefined
    return destination.sections.map((section) => (
      <button
        key={section.id}
        role="menuitemradio"
        data-move-section={section.id}
        aria-checked={section.id === current}
        aria-disabled={section.id === current || undefined}
        title={section.title}
        onClick={() => {
          if (section.id !== current) commit({ kind: 'list', list: destination.id, section: section.id })
        }}
      >
        <span className="ellipsis">{section.title}</span>
        {section.id === current && check}
      </button>
    ))
  }
  return available.map((list) => {
    const current = item.list === list.id
    const preview = list.sections?.map((s) => s.title).join(' · ')
    const hasSections = !!list.sections?.length
    const label = listLabel(list)
    return (
      <button
        key={list.id}
        role="menuitem"
        data-move-list={list.id}
        data-branch={hasSections ? 'sections' : undefined}
        aria-haspopup={hasSections ? 'menu' : undefined}
        aria-current={current || undefined}
        aria-disabled={(current && !hasSections) || undefined}
        aria-label={label}
        aria-description={preview}
        title={preview ? label + ' — ' + preview : label}
        onClick={() => {
          if (hasSections) openList(list.id)
          else if (!current) commit({ kind: 'list', list: list.id })
        }}
      >
        <Circle aria-hidden="true" style={{ color: listColor(list) }} />
        <span className="task-move-label">
          <span className="ellipsis">{label}</span>
          {preview && <small className="ellipsis">{preview}</small>}
        </span>
        {current && check}
        {hasSections && <ChevronRight aria-hidden="true" />}
      </button>
    )
  })
}
