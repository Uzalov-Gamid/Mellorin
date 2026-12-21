import { useState } from 'react'
import { ScopeEditor } from './Editors'
import { listLabel } from './editorModel'
import { priorityLabels } from './lists'
import { UnsupportedShift, type Occurrence, type Scope, type Snapshot } from './model'
import type { TaskActions } from './taskActions'
import { applyBulk, applyScopedEdit, BulkError, permittedScopes, type BulkAction } from './toolsBulk'
import { useText } from './ui'

// When scope is the only remaining choice, each option applies the action directly.
export type MenuAction =
  Extract<BulkAction, { kind: 'priority' | 'date' | 'list' | 'tags' | 'remove' }> | { kind: 'duplicate' }

type Props = {
  data: Snapshot
  item: Occurrence
  action: MenuAction
  actions: TaskActions
  close: () => void
}

export function MenuScope({ data, item, action, actions, close }: Props) {
  const { t, ru, format } = useText()
  const [warning, warn] = useState('')
  const choices = permittedScopes(data, item, action)
  function apply(scope: Scope) {
    try {
      const next =
        action.kind === 'date' && !action.evening
          ? applyScopedEdit(
              data,
              { occ: item, patch: { date: action.date }, single: scope === 'one' },
              scope,
            )
          : applyBulk(data, [item], action, { [item.id]: scope })
      if (next !== data)
        actions.commit(
          next,
          action.kind === 'remove'
            ? t('Moved to Trash', 'Перемещено в корзину')
            : action.kind === 'duplicate'
              ? t('Duplicated', 'Копия создана')
              : t('Changes saved', 'Изменения сохранены'),
        )
      close()
    } catch (error) {
      if (error instanceof BulkError) warn(ru ? error.ru : error.en)
      else if (error instanceof UnsupportedShift)
        warn(
          t(
            'This rule cannot include that date. Move this occurrence only.',
            'Правило не включает эту дату. Перенесите один повтор.',
          ),
        )
      else warn(t('Could not save this change.', 'Не удалось сохранить изменение.'))
    }
  }

  function describe() {
    switch (action.kind) {
      case 'priority':
        return { title: t('Priority', 'Приоритет') + ' · ' + t(...priorityLabels[action.value]) }
      case 'date':
        return {
          title:
            t('Change date', 'Изменить дату') + ' · ' + format(action.date, { dateStyle: 'medium' }),
        }
      case 'list': {
        const list = data.lists.find((l) => l.id === action.list && !l.archived)
        const section = list?.sections?.find((s) => s.id === action.section)
        if (!list || (action.section && !section))
          return {
            title: t('Move to list', 'Перенести в список'),
            unavailable: t(
              'The selected list or section is unavailable.',
              'Выбранный список или колонка недоступны.',
            ),
          }
        return {
          title: t('Move to list', 'Перенести в список'),
          detail: section ? listLabel(list) + ' / ' + section.title : listLabel(list),
        }
      }
      case 'tags':
        return {
          title: t('Change tags', 'Изменить теги'),
          detail: [
            ...action.add.map((tag) => '+#' + tag),
            ...action.remove.map((tag) => '−#' + tag),
          ].join(' '),
        }
      case 'remove':
        return { title: t('Which occurrences should be deleted?', 'Какие повторы удалить?') }
      case 'duplicate':
        return { title: t('Duplicate', 'Дублировать') }
    }
  }
  const { title, detail, unavailable } = describe()
  return (
    <ScopeEditor
      item={item}
      title={title}
      detail={detail}
      choices={unavailable ? [] : choices}
      warning={unavailable || warning}
      apply={apply}
      close={close}
    />
  )
}
