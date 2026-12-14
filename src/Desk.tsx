import { ArrowLeft, PanelLeft, Redo2, Undo2 } from 'lucide-react'
import type { Day } from './model'
import { IconButton, useText } from './ui'
import { CountdownDesk } from './deskDates'
import { FocusDesk } from './deskFocus'
import { DayPlanner } from './deskPlanView'
import type { Base } from './deskShared'

export function Desk({
  data,
  area,
  actions,
  anchor,
  slot,
  canUndo,
  canRedo,
  close,
}: Base & {
  area: 'focus' | 'countdowns' | 'planner'
  anchor: Day
  slot?: number
  canUndo: boolean
  canRedo: boolean
  close: () => void
}) {
  const { t } = useText()
  const common = { data, actions }
  const heading =
    area === 'focus'
      ? t('Focus', 'Фокус')
      : area === 'planner'
        ? t('Day planner', 'План дня')
        : t('Countdown', 'Отсчёты')
  return (
    <main className="calendar-desk">
      <header className="desk-bar">
        <IconButton
          tabIndex={0}
          label={t('Toggle sidebar', 'Боковая панель')}
          onClick={actions.toggleSide}
        >
          <PanelLeft />
        </IconButton>
        <h1>{heading}</h1>
        <span className="spacer" />
        {area !== 'focus' && (
          <div className="desk-controls desk-history-buttons">
            <IconButton
              tabIndex={0}
              label={t('Undo', 'Отменить действие')}
              disabled={!canUndo}
              onClick={actions.undo}
            >
              <Undo2 />
            </IconButton>
            <IconButton
              tabIndex={0}
              label={t('Redo', 'Повторить действие')}
              disabled={!canRedo}
              onClick={actions.redo}
            >
              <Redo2 />
            </IconButton>
          </div>
        )}
        <button tabIndex={0} className="secondary" onClick={close}>
          <ArrowLeft />
          {t('Back to calendar', 'К календарю')}
        </button>
      </header>
      <div key={area} className="desk-scroll">
        {area === 'focus' ? (
          <FocusDesk {...common} />
        ) : area === 'countdowns' ? (
          <CountdownDesk {...common} />
        ) : (
          <DayPlanner {...common} anchor={anchor} slot={slot} />
        )}
      </div>
    </main>
  )
}
