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
  close,
}: Base & {
  area: 'focus' | 'countdowns' | 'planner'
  anchor: Day
  slot?: number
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
        <IconButton label={t('Toggle sidebar', 'Боковая панель')} onClick={actions.toggleSide}>
          <PanelLeft />
        </IconButton>
        <h1>{heading}</h1>
        <span className="spacer" />
        {area !== 'focus' && (
          <div className="desk-controls desk-history-buttons">
            <IconButton label={t('Undo', 'Отменить действие')} onClick={actions.undo}>
              <Undo2 />
            </IconButton>
            <IconButton label={t('Redo', 'Повторить действие')} onClick={actions.redo}>
              <Redo2 />
            </IconButton>
          </div>
        )}
        <button className="secondary" onClick={close}>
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
