import { useMemo, useState } from 'react'
import { Check, Hash, Minus, Plus } from 'lucide-react'
import type { Snapshot, Occurrence } from './model'
import type { BulkAction } from './toolsBulk'
import { searchKey } from './lists'
import { IconButton, useText } from './ui'

export type TagAction = Extract<BulkAction, { kind: 'tags' }>
export function TaskTags({
  menu = false,
  data,
  items,
  action,
  change,
}: {
  menu?: boolean
  data: Snapshot
  items: Occurrence[]
  action: TagAction
  change: (next: TagAction) => void
}) {
  const { t } = useText()
  const [query, setQuery] = useState('')
  const available = useMemo(() => {
    const tags = new Set(data.settings[0].savedTags)
    for (const task of data.tasks) {
      for (const tag of task.tags) tags.add(tag)
      for (const patch of Object.values(task.skip)) for (const tag of patch?.tags || []) tags.add(tag)
    }
    return tags
  }, [data.tasks, data.settings])
  const names = new Set([...items.flatMap((o) => o.tags), ...action.add, ...available])
  const word = query.trim().replace(/^#+/, '').trim()
  const key = searchKey(word)
  const filtered = [...names].filter((tag) => searchKey(tag).includes(key))
  const match = word && filtered.find((tag) => tag.toLowerCase() === word.toLowerCase())
  if (word && !match) filtered.unshift(word)
  function toggle(tag: string) {
    const add = new Set(action.add),
      remove = new Set(action.remove)
    if (add.has(tag)) add.delete(tag)
    else if (remove.has(tag)) remove.delete(tag)
    else if (items.every((o) => o.tags.includes(tag))) remove.add(tag)
    else add.add(tag)
    change({ kind: 'tags', add: [...add], remove: [...remove] })
  }
  return (
    <>
      <input
        type="search"
        data-focus
        maxLength={100}
        value={query}
        aria-label={t('Find or add a tag', 'Найти или создать тег')}
        placeholder={t('Find or add a tag', 'Найти или создать тег')}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && word && !e.nativeEvent.isComposing) {
            e.preventDefault()
            toggle(match || word)
            setQuery('')
          }
        }}
      />
      <div className="tools-choices">
        {filtered.map((tag) => {
          const added = action.add.includes(tag),
            removed = action.remove.includes(tag)
          const current = items.filter((o) => o.tags.includes(tag)).length
          const pressed =
            added || (!removed && (current === items.length ? true : current ? 'mixed' : false))
          return (
            <div key={tag} className="tools-tag">
              <button
                type="button"
                role={menu ? 'menuitemcheckbox' : undefined}
                aria-label={menu ? tag : undefined}
                aria-checked={menu ? pressed : undefined}
                aria-pressed={menu ? undefined : pressed}
                onClick={() => {
                  toggle(tag)
                  if (menu) setQuery('')
                }}
              >
                {added ? (
                  <Plus />
                ) : removed ? (
                  <Minus />
                ) : current === items.length ? (
                  <Check />
                ) : (
                  <Hash />
                )}
                <span className="ellipsis">{tag}</span>
                <small>
                  {added
                    ? t('Add', 'Добавить')
                    : removed
                      ? t('Remove', 'Убрать')
                      : menu
                        ? ''
                        : current + '/' + items.length}
                </small>
              </button>
              {current > 0 && current !== items.length && (
                <IconButton
                  label={t('Remove tag ', 'Убрать тег ') + tag}
                  aria-pressed={removed}
                  onClick={() =>
                    change({
                      ...action,
                      add: action.add.filter((v) => v !== tag),
                      remove: removed ? action.remove.filter((v) => v !== tag) : [...action.remove, tag],
                    })
                  }
                >
                  <Minus />
                </IconButton>
              )}
            </div>
          )
        })}
      </div>
      {menu && !filtered.length && (
        <p className="hint">{t('Type a name to add a tag.', 'Введите название нового тега.')}</p>
      )}
      {!menu && (
        <p className="hint">
          {t('Add', 'Добавить')} {action.add.map((t) => '#' + t).join(', ') || '—'} ·{' '}
          {t('Remove', 'Убрать')} {action.remove.map((t) => '#' + t).join(', ') || '—'}
        </p>
      )}
    </>
  )
}
