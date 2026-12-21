import { useState, useMemo, useRef, useEffect, type ReactNode } from 'react'
import {
  AlarmClock,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  Eye,
  Folder,
  Layers,
  LockKeyhole,
  Sparkles,
} from 'lucide-react'
import { invoke } from '@tauri-apps/api/core'
import type { CommunicationProps } from './Communication'
import { AppSelect } from './AppSelect'
import { listColor } from './colors'
import { asDuration } from './deskShared'
import { DateField } from './DateField'
import { agentError, connectionResult, labels, useAgents } from './agents'
import { clock, sumDays, today, type Layer, type Task, type Snapshot } from './model'
import { useText, IconButton } from './ui'
import { windowDragRegion } from './windowChrome'
import { meetingLink } from './meeting'
import { JoinMeeting } from './meetingUI'
import {
  applyRooms,
  inspectProposal,
  inScope,
  parseRooms,
  planningPrompt,
  proposals,
  roomCandidates,
  slotKey,
  taskReference,
  type RequestScope,
  type Room,
} from './calendarRequest'
import { RequestTable } from './RequestTable'
import './calendarRequests.css'

type Review = {
  base: Snapshot
  rows: Task[]
  rooms: Room[]
  chosen: Map<string, string>
  alreadyLinked?: number
  author: string
}
type Stage = 'scope' | 'choose' | 'preview' | 'conflict' | 'done'
type Props = CommunicationProps & { dismiss: () => void; initial: string }
export default function CalendarRequests({
  data,
  mail,
  dismiss,
  manageAgents,
  saveRequest,
  showDay,
  initial,
  canSave,
}: Props) {
  const { t, format, ru } = useText()
  const { connected, preferred } = useAgents(mail.demo)
  const [selection, select] = useState<string>()
  const provider = connected.find((a) => a.id === (selection ?? (preferred || 'codex')))
  const lists = data.lists.filter((l) => !l.archived)
  const [scope, setScope] = useState<RequestScope>(() => ({
    list: lists[0]?.id || '',
    first: today(),
    last: sumDays(today(), 6),
    layer: 1,
    reminder: true,
  }))
  const { list, section, layer, first, last, reminder } = scope
  const dest = lists.find((l) => l.id === list)
  const [taskPrompt, setTaskPrompt] = useState(initial)
  const [linkPrompt, setLinkPrompt] = useState('')
  const [mode, setMode] = useState<'new' | 'links'>('new')
  const [attachment, attach] = useState<{ key: string; text: string }>()
  const [stage, setStage] = useState<Stage>('scope')
  const [busy, wait] = useState(false)
  const [warning, warn] = useState('')
  const [review, change] = useState<Review>()
  const [kept, keep] = useState(false)
  const [omit, skip] = useState<Set<string>>(new Set())
  const body = useRef<HTMLDivElement>(null)
  const links = mode === 'links'
  const request = links ? linkPrompt : taskPrompt
  const type = links ? setLinkPrompt : setTaskPrompt
  const valid = inScope(data, scope)
  const label = t('Calendar requests', 'Запросы к календарю')
  const key = JSON.stringify([provider?.id, provider?.generation, provider?.model, scope])
  const reference = key === attachment?.key ? attachment.text : undefined
  const current = !!review && data.tasks === review.base.tasks && data.lists === review.base.lists
  const result = useMemo(
    () =>
      review && !links
        ? inspectProposal(
            review.base,
            scope,
            review.rows.filter((r) => !omit.has(slotKey(r))),
          )
        : undefined,
    [review, scope, links, omit],
  )
  const rows = review
    ? links
      ? review.rows.filter((row) => review.chosen.has(row.id))
      : result!.additions
    : []
  const groups = new Map<string, Task[]>()
  for (const task of rows) groups.set(task.date!, [...(groups.get(task.date!) || []), task])
  const overlaps = result?.overlaps ?? []
  const duplicateCount = result?.duplicates.length ?? 0
  const done = stage === 'done'
  const stale = stage !== 'scope' && !done && !current
  const title = links
    ? t('Add meeting links', 'Добавить ссылки на встречи')
    : t('Add tasks', 'Добавить задачи')
  const participant = links ? t('On this Mac', 'На этом Mac') : provider ? labels[provider.id] : ''
  const day = (date: string) => format(date, { weekday: 'short', day: 'numeric', month: 'short' })
  const period = (task: Task) =>
    clock(task.start!) +
    ' – ' +
    (task.start! + task.duration === 1440 ? '24:00' : clock(task.start! + task.duration))
  function update(patch: Partial<RequestScope>) {
    setScope((s) => ({ ...s, ...patch }))
    attach(undefined)
    warn('')
  }
  function reset() {
    change(undefined)
    setStage('scope')
    warn('')
    skip(new Set())
    keep(false)
    attach(undefined)
  }
  useEffect(() => {
    body.current?.scrollTo(0, 0)
  }, [stage])
  useEffect(() => {
    if (warning) body.current?.querySelector('[role=alert]')?.scrollIntoView({ block: 'nearest' })
  }, [warning])
  useEffect(() => {
    attach(undefined)
  }, [key])
  function option(icon: ReactNode, name: string, hint: string, field: ReactNode) {
    return (
      <div className="cr-option">
        <div>
          {icon}
          <div>
            <b>{name}</b>
            <small>{hint}</small>
          </div>
        </div>
        {field}
      </div>
    )
  }
  async function start() {
    if (!valid || busy || !request.trim()) return
    for (const input of body.current?.querySelectorAll('input') ?? [])
      if (!input.reportValidity()) return
    warn('')
    if (links) {
      try {
        const rooms = parseRooms(request)
        const { candidates, alreadyLinked } = roomCandidates(data, scope, rooms)
        if (!candidates.length && !alreadyLinked) {
          warn(
            t(
              'No one-time tasks without links in this range.',
              'В этом диапазоне нет разовых задач без ссылок.',
            ),
          )
          return
        }
        const chosen = new Map(candidates.filter((r) => r.url).map((r) => [r.task.id, r.url]))
        change({
          base: data,
          rooms,
          rows: candidates.map((r) => r.task),
          chosen,
          author: participant,
          alreadyLinked,
        })
        setStage('choose')
      } catch {
        warn(
          t(
            'Use one name and a supported HTTPS meeting link per line.',
            'Введите имя и поддерживаемую HTTPS-ссылку на каждой строке.',
          ),
        )
      }
      return
    }
    if (!provider) return
    wait(true)
    try {
      const answer = await invoke<string>('agent_ask', {
        id: provider.id,
        model: provider.model,
        generation: provider.generation,
        prompt: planningPrompt(request, scope, reference ?? ''),
      })
      connectionResult(provider.id)
      try {
        const tasks = proposals(answer, scope)
        change({ base: data, rooms: [], rows: tasks, chosen: new Map(), author: participant })
        setStage('preview')
      } catch {
        warn(
          t(
            'No valid schedule returned. Specify dates, start times and durations within the selected range.',
            'Уточните даты, время начала и длительность в выбранном диапазоне. Агент не вернул подходящее расписание.',
          ),
        )
      }
    } catch (e) {
      connectionResult(provider.id, e)
      warn(agentError(e, ru))
    } finally {
      wait(false)
      attach(undefined)
    }
  }
  async function apply() {
    if (busy || !canSave || !review || !current || !rows.length || done) return
    if (overlaps.length && !kept) {
      setStage('conflict')
      return
    }
    wait(true)
    warn('')
    try {
      const next = links
        ? applyRooms(data, scope, review.rooms, review.chosen)
        : { ...data, tasks: [...data.tasks, ...rows] }
      await saveRequest(data, next)
      setStage('done')
    } catch (e) {
      warn(
        String(e).includes('stale')
          ? t(
              'The calendar changed. Review the request again.',
              'Календарь изменился. Проверьте запрос заново.',
            )
          : t(
              'Could not save this group. Check the calendar before trying again.',
              'Не удалось сохранить группу. Проверьте календарь перед повтором.',
            ),
      )
    } finally {
      wait(false)
    }
  }
  const roomCount = new Set(review?.chosen.values()).size
  const summary = links
    ? t(roomCount + (roomCount === 1 ? ' room' : ' rooms'), 'Комнат ' + roomCount)
    : asDuration(
        rows.reduce((total, task) => total + task.duration, 0),
        ru,
      )
  const sameTitle = rows.length > 1 && rows.every((r) => r.title === rows[0].title)
  const table = links
    ? rows.length > 1
    : sameTitle && groups.size > 1 && Array.from(groups.values()).every((items) => items.length <= 2)
  function detail(task: Task) {
    if (!review) return null

    const url = review.chosen.get(task.id),
      link = url && meetingLink(url)
    return (
      <div className="cr-item" key={task.id}>
        <div>
          <b>{task.title}</b>
          <small>
            {period(task)}
            {link ? ' · ' + review.rooms.find((r) => r.url === url)?.label : ''}
          </small>
          {link && <small>{link.url}</small>}
        </div>
        {done ? (
          link ? (
            <JoinMeeting link={link} />
          ) : (
            <button onClick={() => showDay(task.date!, layer)}>{t('Open', 'Открыть')}</button>
          )
        ) : (
          !links && (
            <button
              disabled={busy}
              onClick={() => {
                skip(new Set([...omit, slotKey(task)]))
                keep(false)
              }}
            >
              {t('Skip', 'Пропустить')}
            </button>
          )
        )}
      </div>
    )
  }
  const complete = links ? t('Tasks updated', 'Задачи обновлены') : t('Tasks added', 'Задачи добавлены')
  const prompt = links
    ? t('One instructor and meeting URL per line', 'Преподаватель и ссылка на каждой строке')
    : t('Describe the schedule', 'Опишите расписание')
  return (
    <main className="calendar-request">
      <header className="brief-head" data-tauri-drag-region={windowDragRegion}>
        <IconButton label={t('Back to daily brief', 'К обзору дня')} disabled={busy} onClick={dismiss}>
          <ArrowLeft />
        </IconButton>
        <b>{t('Agent', 'Агент')}</b>
        <ChevronRight size={14} />
        <span>{label}</span>
        <small>
          <LockKeyhole size={13} /> {t('This Mac', 'Этот Mac')}
        </small>
        <button className="cr-action" disabled={busy} onClick={manageAgents}>
          {t('Manage agents', 'Настроить агентов')}
        </button>
      </header>
      <div ref={body} className="cr-scroll">
        <div className="cr-body">
          {stage === 'scope' ? (
            <>
              <h2>
                {links
                  ? t('Which tasks need meeting links?', 'Для каких задач нужны ссылки?')
                  : t('Plan with ', 'Планирование с ') + (participant || t('an agent', 'агентом'))}
              </h2>
              <p>
                {t(
                  'Review changes before saving. Your other lists and mail stay private.',
                  'Изменения появятся в календаре после проверки. Другие списки и почта останутся закрыты.',
                )}
              </p>
              <div className="cr-modes">
                {(['new', 'links'] as const).map((value) => (
                  <button
                    key={value}
                    aria-pressed={mode === value}
                    disabled={busy}
                    onClick={() => {
                      setMode(value)
                      warn('')
                      attach(undefined)
                    }}
                  >
                    {value === 'new'
                      ? t('New tasks', 'Новые задачи')
                      : t('Meeting links', 'Ссылки на встречи')}
                  </button>
                ))}
              </div>
              <textarea
                disabled={busy}
                aria-label={prompt}
                value={request}
                onChange={(e) => type(e.target.value)}
                maxLength={7000}
                rows={3}
                placeholder={
                  links
                    ? t(
                        'Name · paste the meeting link after a space',
                        'Имя и через пробел ссылка на встречу',
                      )
                    : t(
                        'For example, schedule a 30-minute design review at 10:00 tomorrow.',
                        'Например, запланируй завтра в 10:00 обсуждение дизайна на 30 минут.',
                      )
                }
              />
              <div className="cr-heading">
                {t('Calendar access', 'Доступ к календарю')}
                <small>{t('This request only', 'Только для этого запроса')}</small>
              </div>
              <form onSubmit={(e) => e.preventDefault()}>
                <fieldset disabled={busy}>
                  {!links &&
                    option(
                      <Sparkles />,
                      t('Agent', 'Агент'),
                      t(
                        'Only the request, dates and optional preview are shared.',
                        'Передаём запрос, даты и выбранный фрагмент.',
                      ),
                      connected.length ? (
                        <AppSelect
                          aria-label={t('Request agent', 'Агент запроса')}
                          value={provider?.id ?? ''}
                          onValueChange={select}
                        >
                          {!provider && (
                            <option value="" disabled>
                              {t('Choose agent', 'Выберите агента')}
                            </option>
                          )}
                          {connected.map((a) => (
                            <option key={a.id} value={a.id}>
                              {labels[a.id]}
                            </option>
                          ))}
                        </AppSelect>
                      ) : (
                        <button className="cr-action" onClick={manageAgents}>
                          {t('Connect agent', 'Подключить агента')}
                        </button>
                      ),
                    )}
                  {option(
                    <Folder />,
                    t('List', 'Список'),
                    t('Only this destination can change.', 'Только выбранное место.'),
                    <AppSelect
                      aria-label={t('Destination', 'Куда добавить')}
                      value={JSON.stringify([list, section])}
                      onValueChange={(v) => {
                        const [id, s] = JSON.parse(v)
                        update({ list: id, section: s || undefined })
                      }}
                    >
                      {lists.flatMap((l) => [
                        <option key={JSON.stringify([l.id])} value={JSON.stringify([l.id, null])}>
                          {l.title}
                        </option>,
                        ...(l.sections ?? []).map((s) => (
                          <option
                            key={JSON.stringify([l.id, s.id])}
                            value={JSON.stringify([l.id, s.id])}
                          >
                            {l.title + ' / ' + s.title}
                          </option>
                        )),
                      ])}
                    </AppSelect>,
                  )}
                  {option(
                    <CalendarDays />,
                    t('Date range', 'Даты'),
                    t('Up to 31 days · Local time', 'До 31 дня · Местное время'),
                    <div className="cr-range">
                      <DateField
                        required
                        aria-label={t('From date', 'С даты')}
                        value={first}
                        onDateChange={(v) => update({ first: v })}
                      />
                      <span>–</span>
                      <DateField
                        required
                        aria-label={t('Through date', 'По дату')}
                        value={last}
                        onDateChange={(v) => update({ last: v })}
                      />
                    </div>,
                  )}
                  {option(
                    <Layers />,
                    t('Layer', 'Слой'),
                    t('Other layers can overlap.', 'Другие слои могут пересекаться.'),
                    <AppSelect
                      aria-label={t('Task layer', 'Слой задач')}
                      value={String(layer)}
                      onValueChange={(v) => update({ layer: Number(v) as Layer })}
                    >
                      {[1, 2, 3].map((i) => (
                        <option key={i} value={String(i)}>
                          {t('Layer ', 'Слой ') + i}
                        </option>
                      ))}
                    </AppSelect>,
                  )}
                  {!links &&
                    option(
                      <AlarmClock />,
                      t('Reminder', 'Напоминание'),
                      t('For each new task.', 'Для каждой новой задачи.'),
                      <AppSelect
                        aria-label={t('Reminder', 'Напоминание')}
                        value={String(reminder)}
                        onValueChange={(v) => update({ reminder: v === 'true' })}
                      >
                        <option value="true">{t('At start', 'В начале')}</option>
                        <option value="false">{t('None', 'Нет')}</option>
                      </AppSelect>,
                    )}
                  {!links &&
                    valid &&
                    provider &&
                    option(
                      <Eye />,
                      t('Task details', 'Данные задач'),
                      t(
                        'Up to 50 titles and times. Edit below before sharing.',
                        'До 50 названий и интервалов. Можно править перед отправкой.',
                      ),
                      <AppSelect
                        aria-label={t('Task details', 'Данные задач')}
                        value={reference !== undefined ? 'times' : 'none'}
                        onValueChange={(value) =>
                          attach(
                            value === 'times' ? { key, text: taskReference(data, scope) } : undefined,
                          )
                        }
                      >
                        <option value="none">{t('Private', 'Не передавать')}</option>
                        <option value="times">{t('Titles and times', 'Названия и время')}</option>
                      </AppSelect>,
                    )}
                  {reference !== undefined && (
                    <textarea
                      rows={4}
                      aria-label={t('Shared schedule', 'Передаваемое расписание')}
                      value={reference}
                      maxLength={12000}
                      onChange={(e) => attach({ key, text: e.target.value })}
                    />
                  )}
                </fieldset>
              </form>
              {!valid && (
                <p role="alert">
                  {t(
                    'Select a list and a valid range of up to 31 days.',
                    'Выберите список и период до 31 дня.',
                  )}
                </p>
              )}
              <div className="cr-note">
                <LockKeyhole size={16} />
                {links
                  ? t(
                      'Local matching only. Repeating tasks and existing meetings are skipped.',
                      'Сопоставление на устройстве. Серии и встречи с уже добавленной ссылкой пропускаются.',
                    )
                  : t(
                      'Only the selected agent receives what you share. Existing tasks cannot be changed here.',
                      'Данные получит только выбранный агент. Существующие задачи останутся без изменений.',
                    )}
              </div>
            </>
          ) : (
            review && (
              <>
                <h2>
                  {done
                    ? complete + ' · ' + rows.length
                    : stage === 'choose'
                      ? t('Check the rooms', 'Проверьте комнаты')
                      : stage === 'conflict'
                        ? t('Review schedule overlaps', 'Проверьте пересечения')
                        : t('Review changes', 'Проверка изменений') + ' · ' + rows.length}
                </h2>
                <p>
                  {review.author} ·{' '}
                  {links
                    ? t(
                        'Only selected tasks will receive a link.',
                        'Ссылки получат только выбранные задачи.',
                      )
                    : t('Each time slot is a separate task.', 'Каждый интервал — отдельная задача.')}
                </p>
                <div className="cr-summary">
                  <span>
                    <Folder size={15} />
                    {dest?.title}
                    {section ? ' / ' + dest?.sections?.find((s) => s.id === section)?.title : ''}
                  </span>
                  <span>
                    <Layers size={15} />
                    {t('Layer ', 'Слой ')}
                    {layer}
                  </span>
                  {!links && reminder && (
                    <span>
                      <AlarmClock size={15} />
                      {t('Alert at start', 'В начале')}
                    </span>
                  )}
                  <span>
                    <CalendarDays size={15} />
                    {day(first)} – {day(last)}
                  </span>
                </div>
                {stale ? (
                  <p role="alert">
                    {t(
                      'The calendar changed during review. Reopen the request to check the latest schedule.',
                      'Календарь изменился. Проверьте актуальные данные перед сохранением.',
                    )}
                  </p>
                ) : stage === 'conflict' ? (
                  <>
                    {overlaps.map(({ task, other }, i) => (
                      <div key={i} className="cr-row">
                        <b>{day(task.date!)}</b>
                        <div>
                          {period(task)} · {task.title}
                          <small>
                            {t('Overlaps', 'Пересекается с')} · {other}
                          </small>
                        </div>
                      </div>
                    ))}
                    <div className="cr-note">
                      {t(
                        'Keeping both leaves all existing items in place. Review the group again before saving.',
                        'Существующие задачи останутся на месте. Перед сохранением проверьте группу ещё раз.',
                      )}
                    </div>
                  </>
                ) : stage === 'choose' ? (
                  <>
                    {!!review.alreadyLinked && (
                      <div className="cr-note">
                        <CheckCircle2 size={16} />
                        {t('Tasks already using these links', 'Эти ссылки уже стоят в задачах')} ·{' '}
                        {review.alreadyLinked}
                      </div>
                    )}
                    {!!review.rows.length && (
                      <div className="cr-heading">
                        {t('Selected', 'Выбрано')} · {rows.length} / {review.rows.length}
                        <small>{summary}</small>
                      </div>
                    )}
                    {review.rows.map((task) => (
                      <div key={task.id} className="cr-row">
                        <div>
                          <b>{task.title}</b>
                          <small>
                            {day(task.date!)} · {period(task)}
                          </small>
                        </div>
                        <AppSelect
                          aria-label={task.title + ' ' + task.date + ' ' + clock(task.start!)}
                          value={review.chosen.get(task.id) || ''}
                          onValueChange={(v) => {
                            const chosen = new Map(review.chosen)
                            if (v) chosen.set(task.id, v)
                            else chosen.delete(task.id)
                            change({ ...review, chosen })
                          }}
                        >
                          <option value="">{t('Skip this task', 'Пропустить')}</option>
                          {review.rooms.map((r) => (
                            <option key={r.label} value={r.url}>
                              {r.label}
                            </option>
                          ))}
                        </AppSelect>
                      </div>
                    ))}
                  </>
                ) : (
                  <>
                    <div className="cr-heading">
                      {sameTitle ? rows[0].title : title}
                      <small>
                        {t(
                          rows.length + (rows.length === 1 ? ' task' : ' tasks'),
                          'Задач ' + rows.length,
                        )}{' '}
                        · {summary} · {Intl.DateTimeFormat().resolvedOptions().timeZone}
                      </small>
                    </div>
                    {table ? (
                      <RequestTable
                        groups={groups}
                        chosen={review.chosen}
                        rooms={review.rooms}
                        color={listColor(dest)}
                        saved={done}
                        day={day}
                        period={period}
                        detail={detail}
                      />
                    ) : (
                      Array.from(groups.entries()).map(([date, tasks]) => (
                        <div className="cr-day" key={date}>
                          <b>{day(date)}</b>
                          <div>{tasks.map(detail)}</div>
                        </div>
                      ))
                    )}
                    {duplicateCount > 0 && (
                      <p>
                        {t('Duplicates skipped', 'Пропущено дублей')} · {duplicateCount}
                      </p>
                    )}
                    <div className="cr-note">
                      {!done && overlaps.length > 0 ? (
                        <AlertCircle size={16} />
                      ) : (
                        <CheckCircle2 size={16} />
                      )}
                      {done
                        ? t(
                            'Saved. You can undo this group in Calendar.',
                            'Сохранено. Группу можно отменить в календаре.',
                          )
                        : !rows.length
                          ? t('No new tasks to save.', 'Нет новых задач для сохранения.')
                          : links
                            ? t(
                                'Only the meeting links shown above will change.',
                                'Изменятся только ссылки на встречи из списка выше.',
                              )
                            : overlaps.length
                              ? t('Overlaps on this layer', 'Пересечения на этом слое') +
                                ' · ' +
                                overlaps.length
                              : t(
                                  'No overlaps on this layer in the selected list.',
                                  'Пересечений на этом слое в выбранном списке нет.',
                                )}
                    </div>
                  </>
                )}
              </>
            )
          )}
          {warning && <p role="alert">{warning}</p>}
        </div>
      </div>
      <footer>
        <small role="status">
          {busy
            ? t('Working…', 'Подождите…')
            : done
              ? t('One-time access ended', 'Разовый доступ завершён')
              : t('No changes saved yet', 'Пока ничего не сохранено')}
        </small>
        <button
          disabled={busy}
          onClick={
            stage === 'scope' || done
              ? dismiss
              : stage === 'conflict' && !stale
                ? () => setStage('preview')
                : stage === 'preview' && links && !stale
                  ? () => setStage('choose')
                  : reset
          }
        >
          {done ? t('Done', 'Готово') : stage === 'scope' ? t('Cancel', 'Отмена') : t('Back', 'Назад')}
        </button>
        {done ? (
          <button className="cr-action" onClick={() => showDay(rows[0].date!, layer)}>
            {t('Open calendar', 'Открыть календарь')}
          </button>
        ) : stage === 'scope' ? (
          <button
            className="cr-action"
            disabled={busy || !request.trim() || !valid || (!links && !provider)}
            onClick={start}
          >
            {links ? t('Check rooms', 'Проверить комнаты') : t('Allow once', 'Разрешить один раз')}
          </button>
        ) : stale ? (
          <button className="cr-action" onClick={reset}>
            {t('Revise request', 'Изменить запрос')}
          </button>
        ) : (stage === 'choose' && !review?.rows.length) || (stage === 'preview' && !rows.length) ? (
          <button className="cr-action" onClick={dismiss}>
            {t('Done', 'Готово')}
          </button>
        ) : stage === 'choose' ? (
          <button className="cr-action" disabled={!rows.length} onClick={() => setStage('preview')}>
            {t('Preview', 'Посмотреть')} · {rows.length}
          </button>
        ) : stage === 'conflict' ? (
          <button
            className="cr-action"
            onClick={() => {
              keep(true)
              setStage('preview')
            }}
          >
            {t('Keep both times', 'Оставить оба')}
          </button>
        ) : (
          <button className="cr-action" disabled={busy || !canSave || !rows.length} onClick={apply}>
            {overlaps.length && !kept
              ? t('Review overlaps', 'Проверить пересечения')
              : links
                ? t('Update tasks', 'Обновить задачи')
                : title}{' '}
            · {rows.length}
          </button>
        )}
      </footer>
    </main>
  )
}
