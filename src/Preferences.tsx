import { CardAppearanceSettings } from './CardAppearanceSettings'
import { AccountContext, ProfileAccess } from './Account'
import { Avatar, ImagePicker, type LocalProfile } from './Profile'
import type { MailAccount } from './mail'
import { UserRound, SlidersHorizontal, Mail } from 'lucide-react'
import { AppSelect, choiceOpen } from './AppSelect'
import { listColor } from './colors'
import { TimeInput } from './TimeInput'
import {
  lazy,
  Suspense,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  Archive,
  Bell,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Eye,
  Globe2,
  Sun,
  Moon,
  Database,
  Keyboard,
  Layers,
  ListChecks,
  PanelLeft,
  Search,
  Sparkles,
  Settings2,
  SquareCheck,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  clock,
  HOUR_LEVELS,
  newTaskMinutes,
  type Arrangement,
  type List,
  type Prefs,
  type SidebarItem,
  type Snapshot,
} from './model'
import { searchKey, smartLabels, smartViews } from './lists'
import { sidebarTools, updateHidden } from './sidebar'
import { native } from './storage'
import { IconButton, MarkSample, Sheet, useText } from './ui'
import { SizeButton } from './preferencesSize'
import { windowDragRegion } from './windowChrome'
import './preferences.css'

const AgentSettings = lazy(() => import('./AgentSettings'))

type Label = [string, string]
type Option<T> = [T, Label, string?]
type Item = {
  key: string
  title: Label
  help?: Label
  aliases?: string
  color?: string
  kind?: 'switch' | 'action' | 'command' | 'value' | 'entry' | 'layer'
  control: ReactNode
}
type Group = { title: Label; items: Item[]; help?: Label; right?: boolean }
export type PreferenceSection =
  | 'profile'
  | 'agents'
  | 'general'
  | 'calendar'
  | 'tasks'
  | 'planning'
  | 'reminders'
  | 'sidebar'
  | 'lists'
  | 'data'
  | 'shortcuts'
type Section = { id: PreferenceSection; title: Label; icon: LucideIcon; groups: Group[] }
type Props = {
  demo: boolean
  saving: boolean
  data: Snapshot
  close: () => void
  change: (patch: Partial<Prefs>) => void
  editList: (list: List) => void
  sources: () => void
  example: () => void
  profile: LocalProfile
  accounts: MailAccount[]
  manageMail: () => void
  initialSection?: PreferenceSection
}

const automatic: Label = ['Automatic', 'Автоматически']
const minutes = (n: number): Label => [n + ' min', n + ' мин']
const same = (name: string): Label => [name, name]

function inputProps(key: string, title: string, help?: Label) {
  return {
    id: 'setting-' + key,
    'aria-label': title,
    'aria-describedby': help ? 'tip-' + key : undefined,
  }
}

function matches(item: Item, words: string[]) {
  const terms = searchKey([...item.title, ...(item.help || []), item.aliases || ''].join(' '))
  return words.every((word) => terms.includes(word))
}

function resultSections(sections: Section[], search: string) {
  const words = search.split(/\s+/u)
  return sections.flatMap((section) => {
    const wholeSection = section.title.some((s) => searchKey(s) === search)
    const groups = section.groups.flatMap((group) => {
      const overview = searchKey(group.help?.join(' ') || '')
      if (
        wholeSection ||
        group.title.some((s) => searchKey(s) === search) ||
        words.every((word) => overview.includes(word))
      )
        return [group]
      const items = group.items.filter((item) => matches(item, words))
      return items.length ? [{ ...group, items }] : []
    })
    return groups.length ? [{ ...section, groups }] : []
  })
}

function PreferenceRow({ item }: { item: Item }) {
  const { t } = useText()
  const { title, help, key, control, kind } = item
  const label = t(...title)
  return (
    <div className={'pref-row pref-' + (kind || 'field')}>
      <div className="pref-copy">
        {kind === 'command' || kind === 'value' || kind === 'action' || kind === 'entry' ? (
          <span>{label}</span>
        ) : (
          <label htmlFor={'setting-' + key}>
            {item.color && (
              <span className="pref-dot" style={{ backgroundColor: item.color }} aria-hidden="true" />
            )}
            {label}
          </label>
        )}
        {help && <p id={'tip-' + key}>{t(...help)}</p>}
      </div>
      <div className="pref-control">{control}</div>
    </div>
  )
}

export function Preferences({
  demo,
  saving,
  data,
  close,
  change,
  editList,
  sources,
  example,
  profile,
  accounts,
  manageMail,
  initialSection = 'general',
}: Props) {
  const { t, ru } = useText()
  const account = useContext(AccountContext)
  const prefs = data.settings[0]
  const [selected, setSelected] = useState(initialSection)
  const [showCards, setShowCards] = useState(false)
  const [query, setQuery] = useState('')
  const [durationDraft, setDurationDraft] = useState<string>()
  const [draftHours, setDraftHours] = useState<[string, string] | null>(null)
  const [draftNames, setDraftNames] = useState<Prefs['names'] | null>(null)
  const [compactAtOpen] = useState(() => window.matchMedia('(max-width: 700px)').matches)
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const nav = useRef<HTMLElement>(null)
  const active = data.lists.filter((l) => !l.archived)
  const archived = data.lists.filter((l) => l.archived)
  const names = draftNames || prefs.names
  const cleanNames = names.map((n) => n.trim()) as Prefs['names']
  const invalidName = cleanNames.findIndex((n) => !n)
  const text = searchKey(query)
  const arrange = prefs.arrange || { by: 'list' }
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const modifier = /Mac|iPad|iPhone/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const hours: [string, string] = draftHours || [
    clock(prefs.workStart ?? 9 * 60),
    clock(prefs.workEnd ?? 18 * 60),
  ]
  const badHours = !!draftHours
  const duration = durationDraft ?? String(newTaskMinutes(prefs))
  const badDuration = !/^\d+$/.test(duration) || +duration < 5 || +duration > 240

  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0
  }, [selected, text, showCards])

  function adjust(patch: Partial<Arrangement>) {
    change({ arrange: { ...arrange, ...patch } })
  }
  function applyNames() {
    if (invalidName !== -1 || !draftNames) return
    if (cleanNames.some((n, i) => n !== prefs.names[i])) change({ names: cleanNames })
    setDraftNames(null)
  }
  function finish(next = close) {
    if (badDuration || badHours || invalidName !== -1) {
      const field = badDuration
        ? 'duration'
        : badHours
          ? hours[0]
            ? 'work-end'
            : 'work-start'
          : 'layer-' + invalidName
      setSelected(badDuration ? 'tasks' : badHours ? 'planning' : 'lists')
      setQuery('')
      requestAnimationFrame(() => document.getElementById('setting-' + field)?.focus())
      return
    }
    applyNames()
    next()
  }
  function navigate(id: PreferenceSection) {
    setShowCards(false)
    setSelected(id)
    setQuery('')
  }
  function clearSearch() {
    setQuery('')
    search.current?.focus()
  }

  function choice<T extends string | number | undefined>(
    key: string,
    title: Label,
    value: T,
    options: Option<T>[],
    update: (value: T) => void,
    help?: Label,
    aliases = '',
    disabled = false,
  ): Item {
    const element = options.find(([v]) => v === value)
    const Icon = {
      language: Globe2,
      clock: Clock3,
      mode: CalendarDays,
      theme: value === 'light' ? Sun : Moon,
    }[key]
    return {
      key,
      title,
      help,
      aliases: aliases + ' ' + options.map(([, labels]) => labels.join(' ')).join(' '),
      control: (
        <div className="pref-select">
          <AppSelect
            {...inputProps(key, t(...title), help)}
            leading={Icon && <Icon aria-hidden="true" size={14} />}
            disabled={disabled}
            value={element?.[0] ?? ''}
            title={element ? t(...element[1]) : undefined}
            onValueChange={(next) => {
              const selected = options.find(([v]) => String(v ?? '') === next)
              if (selected) update(selected[0])
            }}
          >
            {options.map(([id, label, color]) => (
              <option key={String(id ?? '')} value={id ?? ''} data-color={color}>
                {t(...label)}
              </option>
            ))}
          </AppSelect>
        </div>
      ),
    }
  }

  function toggle(
    key: string,
    title: Label,
    checked: boolean,
    update: (value: boolean) => void,
    help?: Label,
    aliases?: string,
    accessibleName = t(...title),
    extra?: ReactNode,
  ): Item {
    return {
      key,
      title,
      help,
      aliases,
      kind: 'switch',
      control: (
        <>
          {extra}
          <span className="pref-toggle">
            <input
              {...inputProps(key, accessibleName, help)}
              role="switch"
              type="checkbox"
              checked={checked}
              onChange={(e) => update(e.target.checked)}
            />
            <span aria-hidden="true" />
          </span>
        </>
      ),
    }
  }

  const sidebarAliases = 'sidebar show hide visible боковая панель на панели показать скрыть видимость'
  function sidebarToggle(id: SidebarItem, title: Label) {
    return toggle(
      'navigation-' + id,
      title,
      !prefs.hiddenSidebarItems?.includes(id),
      (show) => change({ hiddenSidebarItems: updateHidden(prefs.hiddenSidebarItems, id, show) }),
      undefined,
      sidebarAliases,
    )
  }
  function sidebarList(list: List): Item {
    return {
      ...toggle(
        'navigation-list-' + list.id,
        same(list.title),
        !prefs.hiddenSidebarLists?.includes(list.id),
        (show) => change({ hiddenSidebarLists: updateHidden(prefs.hiddenSidebarLists, list.id, show) }),
        list.folder ? same(list.folder) : undefined,
        sidebarAliases + ' list список списки',
        t('Show list · ', 'Показывать список · ') + list.title,
      ),
      color: listColor(list),
    }
  }

  function action(key: string, title: Label, help: Label, label: Label, click: () => void): Item {
    return {
      key,
      title,
      help,
      kind: 'action',
      control: (
        <button
          type="button"
          className="pref-secondary"
          aria-label={t(...title)}
          aria-describedby={'tip-' + key}
          onClick={() => finish(click)}
        >
          {t(...label)}
          <ChevronRight aria-hidden="true" />
        </button>
      ),
    }
  }

  function command(key: string, title: Label, keys: string[]): Item {
    return {
      key,
      title,
      kind: 'command',
      aliases: keys.join(' ') + (keys.includes(modifier) ? ' ctrl cmd command control' : ''),
      control: (
        <span className="pref-keys">
          {keys.map((k, i) => (
            <kbd key={i}>{k}</kbd>
          ))}
        </span>
      ),
    }
  }
  function listEntry(list: List): Item {
    const title = list.title
    const subtitle = list.folder ? same(list.folder) : undefined
    return {
      key: 'list-' + list.id,
      title: same(title),
      help: subtitle,
      kind: 'entry',
      aliases: list.archived ? 'archived archive архив' : 'active list активный список',
      control: (
        <button
          type="button"
          className="pref-secondary"
          aria-label={t('Edit list ', 'Изменить список ') + title}
          onClick={() => finish(() => editList(list))}
        >
          {list.archived ? <Archive aria-hidden="true" /> : <MarkSample mark={list.mark} />}
          {t('Edit', 'Изменить')}
          <ChevronRight aria-hidden="true" />
        </button>
      ),
    }
  }

  function hour(which: 0 | 1, title: Label): Item {
    const key = which ? 'work-end' : 'work-start'
    return {
      key,
      title,
      aliases: 'planning schedule working hours рабочие часы график рабочее время',
      control: (
        <TimeInput
          {...inputProps(key, t(...title))}
          required
          value={hours[which]}
          aria-invalid={badHours || undefined}
          onIncomplete={() => setDraftHours(which ? [hours[0], ''] : ['', hours[1]])}
          onTimeChange={(value) => {
            const next: [string, string] = [...hours]
            next[which] = value
            const [workStart, workEnd] = next.map((v) =>
              /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? +v.slice(0, 2) * 60 + +v.slice(3) : NaN,
            )
            if (workStart < workEnd) {
              setDraftHours(null)
              change({ workStart, workEnd })
            } else setDraftHours(next)
          }}
        />
      ),
    }
  }

  const durationTitle: Label = ['Default task duration', 'Длительность новой задачи']
  const durationHelp: Label = ['Enter 5 to 240 minutes.', 'Укажите от 5 до 240 минут.']
  const layerItems: Item[] = names.map((name, i) => {
    const title: Label = ['Layer ' + (i + 1), 'Слой ' + (i + 1)]
    const key = 'layer-' + i
    return {
      key,
      title,
      aliases: 'layer names названия слоёв ' + prefs.names[i],
      kind: 'layer',
      control: (
        <input
          {...inputProps(key, t(...title))}
          type="text"
          maxLength={24}
          required
          value={name}
          aria-invalid={!name.trim() || undefined}
          onChange={(e) => {
            const next = [...names] as Prefs['names']
            next[i] = e.target.value
            setDraftNames(next)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter') {
              e.preventDefault()
              applyNames()
            }
            if (e.key === 'Escape' && draftNames) {
              e.preventDefault()
              e.stopPropagation()
              setDraftNames(null)
            }
          }}
        />
      ),
    }
  })

  const sections: Section[] = [
    {
      id: 'general',
      title: ['General', 'Общие'],
      icon: Settings2,
      groups: [
        {
          title: ['Language & format', 'Язык и формат'],
          items: [
            choice<'en' | 'ru'>(
              'language',
              ['Language', 'Язык'],
              prefs.language,
              [
                ['en', same('English')],
                ['ru', same('Русский')],
              ],
              (language) => change({ language }),
              undefined,
              'английский russian locale язык интерфейса',
            ),
            choice<'12' | '24'>(
              'clock',
              ['Time format', 'Формат времени'],
              prefs.hourFormat || '24',
              [
                ['24', ['24-hour (14:30)', '24 часа (14:30)']],
                ['12', ['12-hour (2:30 PM)', '12 часов (2:30 PM)']],
              ],
              (hourFormat) => change({ hourFormat }),
              undefined,
              'clock часы am pm 12 24',
            ),
            choice<0 | 1 | 6>(
              'week-start',
              ['Start week on', 'Начало недели'],
              prefs.weekStartsOn ?? 1,
              [
                [1, ['Monday', 'Понедельник']],
                [0, ['Sunday', 'Воскресенье']],
                [6, ['Saturday', 'Суббота']],
              ],
              (weekStartsOn) => change({ weekStartsOn }),
              undefined,
              'first day of week первый день недели',
            ),
            {
              key: 'timezone',
              kind: 'value',
              title: ['Time zone', 'Часовой пояс'],
              aliases: deviceZone + ' timezone',
              help: ['Follows your device settings.', 'Определяется настройками устройства.'],
              control: <span>{deviceZone.replaceAll('_', ' ')}</span>,
            },
          ],
        },
        {
          title: ['Workspace', 'Рабочее пространство'],
          items: [
            choice<'dark' | 'light'>(
              'theme',
              ['Theme', 'Тема'],
              prefs.theme === 'light' ? 'light' : 'dark',
              [
                ['dark', ['Dark', 'Тёмная']],
                ['light', ['Light', 'Светлая']],
              ],
              (theme) => change({ theme }),
              undefined,
              'appearance dark light colours colors оформление тёмная темная светлая цвет интерфейса',
            ),
            toggle(
              'sidebar',
              ['Show sidebar in Lists', 'Боковая панель в списках'],
              prefs.listSidebar ?? prefs.sidebar,
              (listSidebar) => change({ listSidebar }),
              [
                'On small screens, use the sidebar button.',
                'На узком экране панель открывается кнопкой.',
              ],
              'sidebar width automatic reset size ширина боковой панели сбросить размер автоматически',
              undefined,
              <SizeButton
                axis="sidebar"
                saved={prefs.sidebarWidth}
                save={(sidebarWidth) => change({ sidebarWidth })}
              />,
            ),
            toggle(
              'hints',
              ['Show hints on an empty calendar', 'Подсказки в пустом календаре'],
              prefs.onscreen,
              (onscreen) => change({ onscreen }),
              undefined,
              'welcome onboarding приветствие начало работы',
            ),
          ],
        },
      ],
    },
    {
      id: 'calendar',
      title: ['Calendar', 'Календарь'],
      icon: CalendarDays,
      groups: [
        {
          title: ['View', 'Вид календаря'],
          items: [
            choice<Prefs['mode']>(
              'mode',
              ['Calendar view', 'Вид календаря'],
              prefs.mode,
              [
                ['day', ['Day', 'День']],
                ['week', ['Week', 'Неделя']],
                ['multi', ['Multi-day', 'Несколько дней']],
                ['month', ['Month', 'Месяц']],
              ],
              (mode) => change({ mode }),
            ),
            choice(
              'day-count',
              ['Days in multi-day view', 'Число дней в режиме «Несколько дней»'],
              prefs.count,
              Array.from({ length: 14 }, (_, index) => [index + 1, same(String(index + 1))]),
              (count) => change({ count }),
              undefined,
              'дни сколько дней число дней weekdays',
            ),
            choice(
              'zoom',
              ['Time scale', 'Масштаб времени'],
              prefs.zoom,
              HOUR_LEVELS.map((n) => [n, same(Math.round((n * 100) / 64) + '%')]),
              (zoom) => change({ zoom }),
              undefined,
              'zoom масштаб высота часа',
            ),
            toggle(
              'weekends',
              ['Show weekends', 'Показывать выходные'],
              prefs.showWeekends !== false,
              (showWeekends) => change({ showWeekends }),
              ['Applies to Week view.', 'В режиме «Неделя».'],
              'суббота воскресенье выходные дни рабочие дни weekdays saturday sunday',
            ),
          ],
        },
        {
          title: ['Gestures and motion', 'Жесты и анимация'],
          items: [
            toggle(
              'swipe-navigation',
              ['Swipe to change dates', 'Перелистывать даты свайпом'],
              prefs.swipeNavigation !== false,
              (swipeNavigation) => change({ swipeNavigation }),
              [
                'Swipe left or right on the trackpad or touch screen.',
                'Смахните влево или вправо на трекпаде или сенсорном экране.',
              ],
              'gestures touch trackpad scroll жесты прокрутка листать дни недели',
            ),
            toggle(
              'reduce-motion',
              ['Reduce motion', 'Уменьшить движение'],
              !!prefs.reduceMotion,
              (reduceMotion) => change({ reduceMotion }),
              [
                'Turn off animations throughout Mellorin. Otherwise follow the system setting.',
                'Отключить анимацию во всём приложении. По умолчанию действует настройка системы.',
              ],
              'animations transitions эффекты плавность переходы',
            ),
          ],
        },
        {
          title: ['All-day events', 'События на весь день'],
          items: [
            toggle(
              'compact',
              ['Collapse the all-day row', 'Свернуть строку «Весь день»'],
              !!prefs.compactAllDay,
              (compactAllDay) => change({ compactAllDay }),
              undefined,
              'all-day row height automatic reset size высота строки весь день автоматически сбросить размер',
              undefined,
              <SizeButton
                axis="day"
                saved={prefs.allDayHeight}
                save={(allDayHeight) => change({ allDayHeight })}
                disabled={!!prefs.compactAllDay}
              />,
            ),
          ],
        },
        {
          title: ['On the calendar', 'На календаре'],
          items: [
            toggle(
              'completed',
              ['Show completed tasks', 'Показывать выполненные задачи'],
              prefs.showDone,
              (showDone) => change({ showDone }),
              undefined,
              'done finished завершенные скрыть',
            ),
            toggle(
              'markers',
              ['Show time markers', 'Показывать метки времени'],
              prefs.showMarkers !== false,
              (showMarkers) => change({ showMarkers }),
            ),
            toggle(
              'countdowns',
              ['Show countdowns', 'Показывать отсчёты'],
              !!prefs.showCountdowns,
              (showCountdowns) => change({ showCountdowns }),
            ),
          ],
        },
      ],
    },
    {
      id: 'tasks',
      title: ['Tasks', 'Задачи'],
      icon: SquareCheck,
      groups: [
        {
          title: ['New tasks', 'Новые задачи'],
          items: [
            choice<string | undefined>(
              'default-list',
              ['Default list', 'Список по умолчанию'],
              active.some((l) => l.id === prefs.defaultListId) ? prefs.defaultListId : undefined,
              [
                [undefined, automatic],
                ...active.map((l): Option<string> => [
                  l.id,
                  same(l.folder ? l.folder + ' / ' + l.title : l.title),
                  listColor(l),
                ]),
              ],
              (defaultListId) => change({ defaultListId }),
              [
                'When you create a task outside a specific list.',
                'Для задач, созданных вне конкретного списка.',
              ],
            ),
            {
              key: 'duration',
              title: durationTitle,
              help: durationHelp,
              aliases: 'length minutes время продолжительность по умолчанию',
              control: (
                <div className="pref-duration">
                  <input
                    {...inputProps('duration', t(...durationTitle), durationHelp)}
                    type="number"
                    step={1}
                    min={5}
                    max={240}
                    inputMode="numeric"
                    value={duration}
                    aria-invalid={badDuration || undefined}
                    onChange={(e) => {
                      const value = e.target.value
                      if (!/^\d+$/.test(value) || +value < 5 || +value > 240) setDurationDraft(value)
                      else {
                        setDurationDraft(undefined)
                        change({ defaultDuration: +value })
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && badDuration) {
                        e.preventDefault()
                        e.stopPropagation()
                        setDurationDraft(undefined)
                      }
                    }}
                  />
                  <span>{t('min', 'мин')}</span>
                </div>
              ),
            },
          ],
        },
        {
          title: ['Completion', 'Выполнение'],
          items: [
            toggle(
              'dim-completed',
              ['Dim completed tasks', 'Приглушать выполненные задачи'],
              prefs.dimCompleted !== false,
              (dimCompleted) => change({ dimCompleted }),
              [
                'In the calendar and lists. The check and strikethrough stay visible.',
                'В календаре и списках. Галочка и зачёркивание останутся видны.',
              ],
              'opacity transparency fade check прозрачность галочка завершение цвет',
            ),
          ],
        },
        {
          title: ['Repeating tasks', 'Повторяющиеся задачи'],
          items: [
            choice<'due' | 'completion'>(
              'recurrence',
              ['Repeat from', 'Отсчитывать повтор от'],
              prefs.recurrence || 'due',
              [
                ['due', ['Due date', 'Срока задачи']],
                ['completion', ['Completion date', 'Даты выполнения']],
              ],
              (recurrence) => change({ recurrence }),
              [
                'Used unless a task has its own repeat setting.',
                'Действует, если у задачи нет своего правила отсчёта.',
              ],
              'повторы повторение завершение recurrence',
            ),
          ],
        },
        {
          title: ['Appearance', 'Внешний вид'],
          items: [
            action(
              'cards',
              ['Card appearance', 'Карточки задач'],
              [
                'Customize colors, patterns, type and details for each view.',
                'Цвет, узоры, шрифт и детали для каждого вида.',
              ],
              ['Customize', 'Настроить'],
              () => {
                navigate('tasks')
                setShowCards(true)
                requestAnimationFrame(() => panel.current?.focus())
              },
            ),
          ],
        },
      ],
    },
    {
      id: 'planning',
      title: ['Planning', 'Планирование'],
      icon: ListChecks,
      groups: [
        {
          title: ['Working hours', 'Рабочие часы'],
          items: [
            hour(0, ['Start of workday', 'Начало рабочего дня']),
            hour(1, ['End of workday', 'Конец рабочего дня']),
          ],
        },
        {
          title: ['Free time', 'Свободное время'],
          items: [
            choice(
              'gaps',
              ['Minimum free time', 'Минимальное свободное окно'],
              prefs.minGap ?? 0,
              [...new Set([0, 15, 30, 45, 60, 90, 120, prefs.minGap ?? 0])]
                .sort((a, b) => a - b)
                .map((n) => [n, n ? minutes(n) : ['Off', 'Не показывать']]),
              (minGap) => change({ minGap }),
              [
                'Highlight gaps at least this long on the time grid.',
                'На сетке времени будут видны свободные интервалы от указанной длины.',
              ],
              'интервалы окна свободные промежутки gaps slots availability',
            ),
          ],
        },
        {
          title: ['Arrange tasks', 'Разбор задач'],
          items: [
            toggle(
              'drawer',
              ['Show the task panel', 'Показывать панель задач'],
              prefs.drawer,
              (drawer) => change({ drawer }),
              ['Beside the calendar.', 'Рядом с календарём.'],
              'drawer разбор разобрать задачи',
            ),
            choice<Arrangement['by']>(
              'grouping',
              ['Group tasks by', 'Группировать задачи по'],
              arrange.by,
              [
                ['list', ['List', 'Списку']],
                ['tag', ['Tag', 'Тегу']],
                ['priority', ['Priority', 'Приоритету']],
              ],
              (by) => adjust({ by }),
              undefined,
              'метка теги tag grouping группировка',
            ),
            toggle(
              'overdue',
              ['Include overdue tasks', 'Добавить просроченные задачи'],
              !!arrange.overdue,
              (overdue) => adjust({ overdue }),
            ),
            toggle('hide-notes', ['Hide notes', 'Скрыть заметки'], !!arrange.hideNotes, (hideNotes) =>
              adjust({ hideNotes }),
            ),
            toggle(
              'flat',
              ['Hide hierarchy', 'Скрыть иерархию'],
              !!arrange.flat,
              (flat) => adjust({ flat }),
              [
                'Show subtasks at the same level as other tasks.',
                'Подзадачи будут на одном уровне с остальными задачами.',
              ],
            ),
          ],
        },
      ],
    },
    {
      id: 'reminders',
      title: ['Reminders', 'Напоминания'],
      icon: Bell,
      groups: [
        {
          title: ['Notifications', 'Уведомления'],
          items: [
            toggle(
              'notifications',
              ['Enable reminders', 'Включить напоминания'],
              prefs.remindersEnabled !== false,
              (remindersEnabled) => change({ remindersEnabled }),
              [
                'Turning this off keeps reminders attached to tasks.',
                'Если выключить уведомления, напоминания в задачах сохранятся.',
              ],
              'alerts оповещения системные',
            ),
          ],
        },
        {
          title: ['New tasks', 'Новые задачи'],
          items: [
            choice<number | undefined>(
              'lead-time',
              ['Default reminder', 'Напоминание по умолчанию'],
              prefs.defaultReminder,
              [
                [undefined, ['Off', 'Без напоминания']],
                [0, ['At start time', 'В момент начала']],
                ...[5, 10, 15, 30].map((n): Option<number> => [
                  n,
                  [n + ' min before', 'За ' + n + ' мин'],
                ]),
                [60, ['1 hour before', 'За 1 час']],
                [1440, ['1 day before', 'За 1 день']],
              ],
              (defaultReminder) => change({ defaultReminder }),
              ['For new tasks with a start time.', 'Для новых задач с указанным временем начала.'],
              'minutes notifications опережение заранее за сколько минут',
            ),
          ],
        },
        {
          title: ['Delivery', 'Когда придёт напоминание'],
          items: [],
          help: native
            ? [
                'Mellorin must be open and notifications allowed in system settings.',
                'Оставьте Mellorin открытым и разрешите уведомления в настройках системы.',
              ]
            : [
                'The browser preview saves these settings. Notifications are available when the desktop app is open and system permission is granted.',
                'В браузере настройки сохраняются. Уведомления приходят, пока приложение для компьютера открыто и в системе есть разрешение.',
              ],
        },
      ],
    },
    {
      id: 'sidebar',
      title: ['Sidebar', 'Боковая панель'],
      icon: PanelLeft,
      groups: [
        {
          title: ['Smart lists', 'Умные списки'],
          help: [
            'Choose which shortcuts to show in the sidebar and the icon bar.',
            'Выберите разделы для боковой панели и меню слева.',
          ],
          items: smartViews.map((id) => sidebarToggle(id, smartLabels[id])),
        },
        {
          title: ['Lists', 'Списки'],
          right: true,
          help: [
            'Hidden lists still appear in search and in the task editor. Calendar visibility stays the same.',
            'Скрытые списки останутся в поиске и редакторе задач. Видимость в календаре не изменится.',
          ],
          items: active.map(sidebarList),
        },
        {
          title: ['Tools', 'Инструменты'],
          right: true,
          items: [
            ...sidebarTools.map(({ id, title }) => sidebarToggle(id, title)),
            sidebarToggle('sources', ['Connect a source', 'Подключить источник']),
            sidebarToggle('search', ['Search everywhere', 'Поиск по приложению']),
          ],
        },
        {
          title: ['Display', 'Отображение'],
          items: [
            sidebarToggle('miniCalendar', ['Mini calendar', 'Мини-календарь']),
            sidebarToggle('counts', ['Task counts', 'Счётчики задач']),
            sidebarToggle('tags', ['Tags', 'Метки']),
          ],
        },
      ],
    },
    {
      id: 'lists',
      title: ['Lists & layers', 'Списки и слои'],
      icon: Layers,
      groups: [
        {
          title: ['Layer names', 'Названия слоёв'],
          items: [
            choice<Prefs['layer']>(
              'focus-layer',
              ['Active layer', 'Активный слой'],
              prefs.layer,
              [
                [0, ['All layers', 'Все слои']],
                ...prefs.names.map((name, i): Option<Prefs['layer']> => [
                  (i + 1) as Prefs['layer'],
                  same(name),
                ]),
              ],
              (layer) => change({ layer }),
              [
                'Tasks on other layers stay visible in the background.',
                'Задачи других слоёв остаются видны на фоне.',
              ],
            ),
            ...layerItems,
          ],
        },
        { title: ['Active lists', 'Активные списки'], items: active.map(listEntry) },
        ...(archived.length
          ? [{ title: ['Archived lists', 'Списки в архиве'] as Label, items: archived.map(listEntry) }]
          : []),
      ],
    },
    {
      id: 'agents',
      title: ['Agents', 'Агенты'],
      icon: Sparkles,
      groups: [
        {
          title: ['Chat', 'Чат'],
          items: [
            {
              key: 'agent-connections',
              title: ['Agent connections', 'Подключение агентов'],
              aliases: 'codex ollama claude openai anthropic api keys модели чат',
              control: null,
            },
          ],
        },
      ],
    },
    {
      id: 'data',
      title: ['Data', 'Данные'],
      icon: Database,
      groups: [
        {
          title: ['Files & backups', 'Файлы и резервные копии'],
          items: [
            action(
              'sources',
              ['Import, export and backups', 'Импорт, экспорт и резервные копии'],
              [
                'Transfer your calendar or restore a saved copy.',
                'Перенесите календарь или восстановите его из копии.',
              ],
              ['Open', 'Открыть'],
              sources,
            ),
            action(
              'example',
              ['Explore an example week', 'Открыть пример недели'],
              [
                'Try sample tasks in a separate workspace.',
                'Попробуйте календарь на примере вымышленных задач.',
              ],
              ['Explore', 'Посмотреть'],
              example,
            ),
          ],
        },
        {
          title: ['Storage', 'Хранение данных'],
          items: [],
          help: native
            ? [
                'Calendar data stays in a local SQLite database on this device.',
                'Данные календаря хранятся в локальной базе SQLite на этом устройстве.',
              ]
            : [
                'The browser preview stores data separately from the desktop app.',
                'В браузере данные хранятся отдельно от приложения для компьютера.',
              ],
        },
      ],
    },
    {
      id: 'shortcuts',
      title: ['Keyboard shortcuts', 'Горячие клавиши'],
      icon: Keyboard,
      groups: [
        {
          title: ['General actions', 'Основные действия'],
          items: [
            command('create', ['New task', 'Новая задача'], ['N']),
            command('find', ['Search', 'Поиск'], ['F']),
            command('find-key', ['Search tasks and lists', 'Поиск задач и списков'], [modifier, 'F']),
            command(
              'lists-sidebar',
              ['Toggle sidebar in Lists', 'Боковая панель в списках'],
              [modifier, 'B'],
            ),
            command('settings', ['Open settings', 'Открыть настройки'], [modifier, ',']),
            command('select-all', ['Select all tasks', 'Выбрать все задачи'], [modifier, 'A']),
            command('undo', ['Undo', 'Отменить действие'], [modifier, 'Z']),
            command('redo', ['Redo', 'Вернуть действие'], [modifier, 'Shift', 'Z']),
            command('close', ['Cancel or close', 'Отменить или закрыть'], ['Esc']),
          ],
        },
        {
          title: ['Calendar navigation', 'Навигация по календарю'],
          right: true,
          items: [
            command('today', ['Today', 'Сегодня'], ['T']),
            command('jump', ['Go to date', 'Перейти к дате'], ['G']),
            command('step', ['Previous or next day', 'Предыдущий или следующий день'], ['←', '→']),
            command(
              'views',
              ['Day, week, multi-day, month', 'День, неделя, несколько дней, месяц'],
              ['1', '2', '3', '4'],
            ),
            command('zoom-in', ['Zoom in', 'Увеличить масштаб'], [modifier, '+']),
            command('zoom-out', ['Zoom out', 'Уменьшить масштаб'], [modifier, '−']),
            command('reset', ['Reset zoom', 'Сбросить масштаб'], [modifier, '0']),
          ],
        },
        {
          title: ['Active calendar layer', 'Активный слой календаря'],
          right: true,
          items: [
            command('show-all-layers', ['All layers', 'Все слои'], ['Shift', '0']),
            ...cleanNames.map((name, i) =>
              command('show-layer-' + i, same(name || prefs.names[i]), ['Shift', String(i + 1)]),
            ),
          ],
        },
      ],
    },
  ]

  const profileSection: Section = {
    id: 'profile',
    title: ['Profile', 'Профиль'],
    icon: UserRound,
    groups: [
      {
        title: ['Personal details', 'Личные данные'],
        items: [
          {
            key: 'avatar',
            kind: 'action',
            title: ['Profile image', 'Фотография'],
            help: [profile.name || 'On this device', profile.name || 'На этом устройстве'],
            control: (
              <>
                <Avatar profile={profile} />
                <ImagePicker profile={profile} />
              </>
            ),
          },
          {
            key: 'profile-name',
            title: ['Display name', 'Отображаемое имя'],
            control: (
              <input
                id="setting-profile-name"
                aria-label={t('Display name', 'Отображаемое имя')}
                autoComplete="off"
                maxLength={100}
                value={profile.name}
                placeholder={t('Your name', 'Ваше имя')}
                onChange={(e) => profile.change({ name: e.target.value })}
              />
            ),
          },
          {
            key: 'device-zone',
            kind: 'value',
            title: ['Time zone', 'Часовой пояс'],
            help: ['Follows your device settings.', 'Как в настройках устройства.'],
            control: <span>{deviceZone}</span>,
          },
        ],
      },
      {
        title: ['Connected mail accounts', 'Подключённые ящики'],
        items: accounts
          .filter((a) => !a.localOnly)
          .map((a): Item => ({
            key: a.id,
            kind: 'action',
            title: [a.address, a.address],
            help: same(
              a.provider === 'google' ? 'Google' : a.provider === 'microsoft' ? 'Microsoft' : 'IMAP',
            ),
            control: (
              <button className="pref-secondary" type="button" onClick={() => finish(manageMail)}>
                <SlidersHorizontal size={15} />
                {t('Manage', 'Управление')}
              </button>
            ),
          })),
        help: accounts.some((a) => !a.localOnly)
          ? undefined
          : ['No mail accounts connected.', 'Почтовые ящики пока не подключены.'],
      },
      {
        title: ['Mail', 'Почта'],
        items: [
          {
            key: 'mail-accounts',
            kind: 'command',
            title: ['Mail settings', 'Настройки почты'],
            help: [
              'Connect a mailbox and choose a sending address.',
              'Подключите ящик и выберите адрес отправки.',
            ],
            control: (
              <button className="pref-secondary" type="button" onClick={() => finish(manageMail)}>
                <Mail size={15} />
                {t('Open', 'Открыть')}
              </button>
            ),
          },
        ],
      },
    ],
  }
  const allSections = [profileSection, ...sections]
  const current = allSections.find((section) => section.id === selected) || sections[0]
  const results = text ? resultSections(allSections, text) : [current]
  const badInput = badDuration || badHours || invalidName !== -1
  const warning = badDuration
    ? t('Enter a whole number from 5 to 240.', 'Введите целое число от 5 до 240.')
    : badHours
      ? t('End time must be later on the same day.', 'Конец должен быть позже начала в тот же день.')
      : invalidName !== -1
        ? t('Layer names cannot be empty.', 'У каждого слоя должно быть название.')
        : ''
  function resetInput() {
    setDurationDraft(undefined)
    setDraftHours(null)
    if (invalidName !== -1) setDraftNames(null)
  }
  function keys(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.defaultPrevented || choiceOpen()) return
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') {
      e.preventDefault()
      search.current?.focus()
      search.current?.select()
    }
    if (e.key === 'Escape' && (query || badInput)) {
      e.preventDefault()
      e.stopPropagation()
      if (query) clearSearch()
      else resetInput()
    }
  }
  function navigateKeys(e: KeyboardEvent<HTMLElement>) {
    if (e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing) return
    if ((e.target as HTMLElement).closest('.profile-entry')) return
    const index = sections.indexOf(current)
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? sections.length - 1
          : e.key === 'ArrowDown'
            ? (index + 1) % sections.length
            : e.key === 'ArrowUp'
              ? (index - 1 + sections.length) % sections.length
              : -1
    if (next === -1) return
    e.preventDefault()
    const id = sections[next].id
    navigate(id)
    nav.current?.querySelector<HTMLButtonElement>('[data-section="' + id + '"]')?.focus()
  }
  function renderGroup(group: Group) {
    return (
      <section key={group.title[0]} className="pref-group">
        <h4>{t(...group.title)}</h4>
        {group.help && <p>{t(...group.help)}</p>}
        {group.items.map((item) => (
          <PreferenceRow key={item.key} item={item} />
        ))}
      </section>
    )
  }
  function sectionLinks(group: Section[]) {
    return group.map(({ id, title, icon: Icon }) => (
      <button
        type="button"
        key={id}
        data-section={id}
        aria-current={selected === id && !text ? 'page' : undefined}
        tabIndex={selected === id || (selected === 'profile' && id === 'general') ? 0 : -1}
        onClick={() => navigate(id)}
      >
        <Icon aria-hidden="true" />
        <span>{t(...title)}</span>
        {selected === id && !text && <ChevronRight className="pref-current" aria-hidden="true" />}
      </button>
    ))
  }
  return (
    <Sheet title={t('Settings', 'Настройки')} close={() => finish()} wide>
      <div className="pref-shell" onKeyDown={keys}>
        <div className="pref-rail">
          {windowDragRegion && (
            <div className="pref-drag" data-tauri-drag-region={windowDragRegion} aria-hidden="true" />
          )}
          <div className="pref-search">
            <Search aria-hidden="true" />
            <input
              ref={search}
              type="text"
              role="searchbox"
              data-focus={compactAtOpen ? undefined : true}
              spellCheck={false}
              autoComplete="off"
              placeholder={t('Search settings', 'Поиск настроек')}
              aria-label={t('Search settings', 'Поиск настроек')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'ArrowDown')) return
                e.preventDefault()
                const target =
                  panel.current?.querySelector<HTMLElement>(
                    '.pref-control :is(input, button):enabled',
                  ) || panel.current?.querySelector<HTMLElement>('button:enabled')
                target?.focus()
              }}
            />
            {query && (
              <IconButton label={t('Clear search', 'Очистить поиск')} onClick={clearSearch}>
                <X />
              </IconButton>
            )}
          </div>
          <nav
            ref={nav}
            className="pref-sections"
            aria-label={t('Settings sections', 'Разделы настроек')}
            aria-description={t(
              'Use the up and down arrows to switch sections.',
              'Переключайте разделы стрелками вверх и вниз.',
            )}
            onKeyDown={navigateKeys}
          >
            <button
              type="button"
              className="profile-entry"
              tabIndex={0}
              aria-label={t('Profile', 'Профиль')}
              aria-current={selected === 'profile' && !text ? 'page' : undefined}
              onClick={() => navigate('profile')}
            >
              <Avatar profile={profile} />
              <span>
                <b>{profile.name.trim() || t('Profile', 'Профиль')}</b>
                <small>
                  {(!demo && account?.email) ||
                    accounts.find((a) => !a.localOnly)?.address ||
                    t('On this device', 'На этом устройстве')}
                </small>
              </span>
              <ChevronRight size={14} />
            </button>
            <h3>{t('Preferences', 'Параметры')}</h3>
            {sectionLinks(sections.slice(0, 5))}
            <h3>{t('Workspace', 'Рабочее пространство')}</h3>
            {sectionLinks(sections.slice(5))}
          </nav>
          <div className="pref-select pref-jump">
            <AppSelect
              aria-label={t('Settings section', 'Раздел настроек')}
              data-focus={compactAtOpen ? true : undefined}
              value={text ? '' : selected}
              onValueChange={(next) => navigate(next as PreferenceSection)}
            >
              {text && (
                <option value="" disabled>
                  {t('Search results', 'Результаты поиска')}
                </option>
              )}
              {allSections.map(({ id, title }) => (
                <option key={id} value={id}>
                  {t(...title)}
                </option>
              ))}
            </AppSelect>
          </div>
        </div>

        <div className="pref-body">
          <div className="pref-heading" data-tauri-drag-region={windowDragRegion}>
            <h3 id="pref-heading">
              {text ? (
                t('Search results', 'Результаты поиска')
              ) : showCards && selected === 'tasks' ? (
                <span className="appearance-trail">
                  <button type="button" onClick={() => navigate('tasks')}>
                    {t(...current.title)}
                  </button>
                  <ChevronRight size={14} aria-hidden />
                  {t('Card appearance', 'Карточки задач')}
                </span>
              ) : (
                t(...current.title)
              )}
            </h3>
            <span className="sr" role="status">
              {text
                ? t('Sections found', 'Найдено разделов') + ' · ' + results.length
                : t(...current.title)}
            </span>
          </div>
          <div
            className="pref-scroll"
            role="region"
            aria-labelledby="pref-heading"
            ref={panel}
            tabIndex={0}
          >
            {results.map(({ id, title, groups }) => (
              <div
                key={id}
                className={id === 'sidebar' ? 'pref-section pref-sidebar-section' : 'pref-section'}
              >
                {text && (
                  <button className="pref-result-link" type="button" onClick={() => navigate(id)}>
                    {t(...title)}
                    <ChevronRight aria-hidden="true" />
                  </button>
                )}
                {id === 'profile' && !text && !demo && account && (
                  <ProfileAccess account={account} ru={ru} disabled={saving} />
                )}
                {id === 'tasks' && showCards && !text ? (
                  <CardAppearanceSettings prefs={prefs} change={change} />
                ) : id === 'agents' ? (
                  !text && (
                    <Suspense fallback={<div role="status">…</div>}>
                      <AgentSettings demo={demo} />
                    </Suspense>
                  )
                ) : groups.some((group) => group.right) && !text ? (
                  <div className="pref-columns">
                    <div>{groups.filter((group) => !group.right).map(renderGroup)}</div>
                    <div>{groups.filter((group) => group.right).map(renderGroup)}</div>
                  </div>
                ) : (
                  groups.map(renderGroup)
                )}
              </div>
            ))}
            {!results.length && (
              <div className="pref-empty">
                <Search aria-hidden="true" />
                <h4>{t('No matching settings', 'Настройки не найдены')}</h4>
                <p>
                  {t(
                    'Try a different word in English or Russian.',
                    'Попробуйте другое слово на русском или английском.',
                  )}
                </p>
                <button className="pref-secondary" type="button" onClick={clearSearch}>
                  {t('Show all settings', 'Показать все настройки')}
                </button>
              </div>
            )}
          </div>

          <footer className="pref-footer">
            {badInput ? (
              <>
                <span role="alert" className="pref-error">
                  {warning}
                </span>
                <button type="button" className="pref-secondary" onClick={resetInput}>
                  {t('Revert', 'Отменить ввод')}
                </button>
              </>
            ) : draftNames ? (
              <button type="button" className="pref-secondary" onClick={applyNames}>
                <Check aria-hidden="true" />
                {t('Apply names', 'Сохранить названия')}
              </button>
            ) : selected === 'sidebar' && !text ? (
              <button
                type="button"
                className="pref-secondary"
                disabled={!prefs.hiddenSidebarItems?.length && !prefs.hiddenSidebarLists?.length}
                onClick={() => change({ hiddenSidebarItems: undefined, hiddenSidebarLists: undefined })}
              >
                <Eye size={14} aria-hidden="true" />
                {t('Show all', 'Показать всё')}
              </button>
            ) : (
              <span className="pref-status">
                {selected === 'agents'
                  ? t('You decide which agents to connect.', 'Подключайте только нужных вам агентов.')
                  : t('Changes apply automatically', 'Настройки применяются сразу')}
              </span>
            )}
            <button type="button" className="pref-primary" onClick={() => finish()}>
              <Check size={14} aria-hidden="true" />
              {t('Done', 'Готово')}
            </button>
          </footer>
        </div>
      </div>
    </Sheet>
  )
}
