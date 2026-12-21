import { ArrowUpRight, Check } from 'lucide-react'
import { useState } from 'react'
import { AppSelect } from './AppSelect'
import {
  cardPaint,
  cardScope,
  cardsFor,
  cardViews,
  changeCards,
  defaultCards,
  type CardOptions,
  type CardView,
} from './cardAppearance'
import { eventColors } from './colors'
import { asDuration } from './deskShared'
import { MeetingIcon } from './meetingIcon'
import type { Prefs } from './model'
import { useText } from './ui'
import './preferencesCards.css'

type Props = { prefs: Prefs; change: (patch: Partial<Prefs>) => void }
export function CardAppearanceSettings({ prefs, change }: Props) {
  const { t, ru } = useText()
  const [view, setView] = useState<CardView>('calendar')
  const [copy, setCopy] = useState<CardView[] | null>(null)
  const [applied, setApplied] = useState(false)
  const cards = cardsFor(prefs, view)
  const names: Record<CardView, string> = {
    calendar: t('Calendar', 'Календарь'),
    month: t('Month', 'Месяц'),
    day: t('Day schedule', 'Расписание дня'),
    arrange: t('Arrange tasks', 'Размещение задач'),
  }
  const styles = {
    solid: t('Solid', 'Сплошная'),
    muted: t('Muted', 'Приглушённая'),
    outline: t('Outline', 'Контур'),
  }
  const patterns = { solid: t('Solid', 'Без узора'), striped: t('Striped', 'Полосы') }
  const update = (patch: Partial<CardOptions>) => {
    setApplied(false)
    change(changeCards(prefs, view, patch))
  }
  function select(
    key: keyof CardOptions,
    label: string,
    options: Record<string, string>,
    swatch = false,
  ) {
    const current = cards[key]
    return (
      <div className="appearance-row">
        <label htmlFor={'card-' + key}>{label}</label>
        <div className="pref-select">
          <AppSelect
            id={'card-' + key}
            aria-label={label}
            value={String(current)}
            leading={
              swatch && <i aria-hidden className="appearance-swatch" data-card-pattern={current} />
            }
            onValueChange={(v) => update({ [key]: typeof current === 'number' ? Number(v) : v })}
          >
            {Object.entries(options).map(([v, name]) => (
              <option key={v} value={v}>
                {name}
              </option>
            ))}
          </AppSelect>
        </div>
      </div>
    )
  }
  const opacity = t('Fill opacity', 'Непрозрачность заливки')
  const stripe = t('List color stripe', 'Полоса цвета списка')
  const heading = t('Card style', 'Стиль карточки')
  const customize = t('Customize', 'Настроить')
  return (
    <div className="appearance-settings">
      <div className="appearance-header">
        <label htmlFor="card-view">{customize}</label>
        <div className="pref-select">
          <AppSelect
            id="card-view"
            aria-label={customize}
            value={view}
            onValueChange={(v) => {
              setView(v as CardView)
              setCopy(null)
              setApplied(false)
            }}
          >
            {cardViews.map((v) => (
              <option key={v} value={v}>
                {names[v]}
              </option>
            ))}
          </AppSelect>
        </div>
        <button type="button" className="appearance-link" onClick={() => update(defaultCards(view))}>
          {t('Restore defaults', 'Сбросить настройки')}
        </button>
      </div>
      <div className="appearance-columns">
        <div>
          <h4>{heading}</h4>
          <div className="appearance-styles" role="group" aria-label={heading}>
            {Object.entries(styles).map(([fill, label]) => (
              <button
                type="button"
                key={fill}
                aria-pressed={cards.fill === fill}
                onClick={() => update({ fill: fill as CardOptions['fill'] })}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="appearance-row">
            <label htmlFor="card-opacity">{opacity}</label>
            <div className="appearance-level">
              <input
                id="card-opacity"
                type="range"
                min="0"
                max="100"
                step="1"
                disabled={cards.fill === 'outline'}
                value={cards.fill === 'outline' ? 0 : cards.opacity}
                onChange={(e) => update({ opacity: e.target.valueAsNumber })}
              />
              <output htmlFor="card-opacity">{cards.fill === 'outline' ? 0 : cards.opacity}%</output>
            </div>
          </div>
          <div className="appearance-row">
            <label htmlFor="card-stripe">{stripe}</label>
            <span className="pref-toggle">
              <input
                id="card-stripe"
                type="checkbox"
                role="switch"
                aria-label={stripe}
                checked={cards.stripe}
                onChange={(e) => update({ stripe: e.target.checked })}
              />
              <span aria-hidden />
            </span>
          </div>
          {select('completion', t('Completion circle', 'Отметка выполнения'), {
            fit: t('When it fits', 'Если помещается'),
            hover: t('On hover', 'При наведении'),
            hidden: t('Hidden', 'Скрыть'),
          })}
          {view !== 'arrange' &&
            select('time', t('Time and duration', 'Время и длительность'), {
              range: t('Start and end', 'Начало и конец'),
              start: t('Start only', 'Только начало'),
              duration: t('Duration', 'Длительность'),
              hidden: t('Hidden', 'Скрыть'),
            })}
          <h4>{t('Patterns', 'Узоры')}</h4>
          {select('planned', t('Planned', 'Запланированные'), patterns, true)}
          {view === 'calendar' &&
            select(
              'suggested',
              t('Suggested', 'Предложенные'),
              { ...patterns, dotted: t('Dotted', 'Точки') },
              true,
            )}
          {view !== 'arrange' && select('completed', t('Completed', 'Выполненные'), patterns, true)}
          <h4>{t('Text and spacing', 'Текст и отступы')}</h4>
          {select('font', t('Typeface', 'Шрифт'), {
            system: t('System', 'Системный'),
            helvetica: 'Helvetica Neue',
            arial: 'Arial',
            mono: t('Monospace', 'Моноширинный'),
          })}
          {select('weight', t('Title weight', 'Начертание'), {
            regular: t('Regular', 'Обычное'),
            medium: t('Medium', 'Среднее'),
            semibold: t('Semibold', 'Полужирное'),
            bold: t('Bold', 'Жирное'),
          })}
          {select(
            'size',
            t('Title size', 'Размер заголовка'),
            Object.fromEntries([11, 12, 13, 14, 15].map((n) => [n, n + (ru ? ' пт' : ' pt')])),
          )}
          {view !== 'month' &&
            select('lines', t('Title lines', 'Строки заголовка'), {
              1: t('One line', 'Одна строка'),
              2: t('Up to 2 lines', 'До двух строк'),
            })}
          {select('spacing', t('Spacing', 'Отступы'), {
            compact: t('Compact', 'Компактные'),
            relaxed: t('Relaxed', 'Свободные'),
          })}
        </div>
        <div className="appearance-preview">
          <h4>{t('Preview', 'Предпросмотр')}</h4>
          <CardSamples cards={cards} view={view} />
          <p>
            {t(
              'Meetings use the same style as planned tasks.',
              'Оформление встречи совпадает с обычной задачей.',
            )}
            <br />
            {t('Changes apply to this view only.', 'Изменения действуют только в этом виде.')}
          </p>
          {copy === null ? (
            <button
              type="button"
              className="appearance-link"
              onClick={() => {
                setCopy([])
                setApplied(false)
              }}
            >
              {t('Apply these settings to other views…', 'Применить к другим видам…')}
            </button>
          ) : (
            <div className="appearance-copy">
              {cardViews
                .filter((v) => v !== view)
                .map((v) => (
                  <label key={v}>
                    <input
                      type="checkbox"
                      checked={copy.includes(v)}
                      onChange={(e) =>
                        setCopy(e.target.checked ? [...copy, v] : copy.filter((key) => key !== v))
                      }
                    />
                    {names[v]}
                  </label>
                ))}
              <button type="button" className="appearance-link" onClick={() => setCopy(null)}>
                {t('Cancel', 'Отмена')}
              </button>
              <button
                type="button"
                className="pref-secondary"
                disabled={!copy.length}
                onClick={() => {
                  change(changeCards(prefs, view, {}, copy))
                  setApplied(true)
                  setCopy(null)
                }}
              >
                {t('Apply', 'Применить')}
              </button>
            </div>
          )}
          {applied && <p role="status">{t('Settings applied.', 'Настройки применены.')}</p>}
        </div>
      </div>
    </div>
  )
}

function CardSamples({ cards, view }: { cards: CardOptions; view: CardView }) {
  const { time, t, ru } = useText()
  const rows = view === 'arrange' || view === 'month'
  const sample = (
    title: string,
    tone: string,
    start: number,
    duration: number,
    state: 'planned' | 'completed' | 'suggested' = 'planned',
    meeting = false,
  ) => {
    const colors = eventColors(undefined, tone)
    const compact = duration <= 20 || rows
    const suggested = state === 'suggested'
    const completed = state === 'completed'
    const when =
      cards.time === 'duration'
        ? asDuration(duration, ru)
        : time(start) +
          (cards.time === 'range' && (!compact || view === 'month')
            ? ' – ' + time(start + duration)
            : '')
    return (
      <div
        className={
          'appearance-sample' +
          (suggested ? ' appearance-suggestion' : '') +
          (completed ? ' appearance-done' : '')
        }
        data-compact={compact || undefined}
        data-card-pattern={cards[state]}
        style={
          {
            ...colors,
            ...cardPaint(cards, colors['--card-fill']),
            ...(!rows && { top: (start - 480) * 1.47, height: duration * 1.47 - 2 }),
            '--list-edge': tone,
          } as React.CSSProperties
        }
      >
        {meeting && <MeetingIcon provider="Google Meet" />}
        <strong>{title}</strong>
        {view !== 'arrange' && cards.time !== 'hidden' && <small>{when}</small>}
        {suggested ? (
          <span className="appearance-label">{t('Suggested', 'Предложено')}</span>
        ) : (
          cards.completion !== 'hidden' && (
            <span className="appearance-circle">{completed && <Check size={11} />}</span>
          )
        )}
        {meeting && !rows && (
          <div className="appearance-provider">
            Google Meet{' '}
            <span>
              {t('Join', 'Подключиться')} <ArrowUpRight size={12} />
            </span>
          </div>
        )}
      </div>
    )
  }
  return (
    <div className="appearance-samples" aria-hidden {...cardScope(cards)} data-rows={rows || undefined}>
      <header>
        {view === 'arrange' ? t('Work', 'Работа') : t('Monday, Apr 15', 'Понедельник, 15 апреля')}
      </header>
      {!rows &&
        [8, 9, 10, 11, 12].map((h) => (
          <div key={h} className="appearance-hour">
            {time(h * 60)}
          </div>
        ))}
      <div className="appearance-entries">
        {view !== 'arrange' &&
          sample(t('Plan the week', 'План на неделю'), '#70A5EC', 510, 45, 'completed')}
        {sample(t('Reply to Alex', 'Ответить Алексею'), '#FA8587', 555, 20)}
        {view !== 'day' &&
          sample(
            t('Prepare release notes', 'Подготовить описание релиза'),
            '#70A5EC',
            575,
            40,
            view === 'calendar' ? 'suggested' : 'planned',
          )}
        {sample(t('Design review', 'Обсуждение дизайна'), '#FA8587', 630, 75, 'planned', true)}
        {sample(t('Take a break', 'Перерыв'), '#75BE99', 705, 20)}
      </div>
    </div>
  )
}
