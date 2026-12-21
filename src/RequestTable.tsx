import { Fragment, useState, type ReactNode } from 'react'
import { ChevronRight, Link2 } from 'lucide-react'
import { asDuration } from './deskShared'
import type { Task } from './model'
import { useText } from './ui'
import { JoinMeeting } from './meetingUI'
import { meetingLink, meetingName } from './meeting'
import type { Room } from './calendarRequest'

type Props = {
  groups: Map<string, Task[]>
  chosen: Map<string, string>
  rooms: Room[]
  color?: string
  saved: boolean
  day: (date: string) => string
  period: (task: Task) => string
  detail: (task: Task) => ReactNode
}

// Show the compact comparison only when every title fits in the shared
// heading. The ordinary list keeps different titles and longer days visible.
export function RequestTable({ groups, chosen, rooms, color, saved, day, period, detail }: Props) {
  const { t, ru } = useText()
  const [expanded, setExpanded] = useState('')
  const byRoom = rooms.length > 0
  const entries = byRoom ? new Map<string, Task[]>() : groups
  if (byRoom) {
    for (const tasks of groups.values())
      for (const task of tasks) {
        const url = chosen.get(task.id)!
        entries.set(url, [...(entries.get(url) ?? []), task])
      }
  }
  const headers = byRoom
    ? [t('Instructor', 'Преподаватель'), t('Tasks', 'Задачи'), t('Meeting link', 'Ссылка на встречу')]
    : [
        t('Day', 'День'),
        t('First session', 'Первый интервал'),
        t('Second session', 'Второй интервал'),
        t('Duration', 'Длительность'),
      ]
  const toggle = (id: string) => setExpanded(id === expanded ? '' : id)
  return (
    <table
      className={byRoom ? 'cr-table cr-rooms' : 'cr-table'}
      aria-label={
        byRoom
          ? t('Review meeting links', 'Проверка ссылок')
          : t('Review schedule', 'Проверка расписания')
      }
    >
      <thead>
        <tr>
          {headers.map((text) => (
            <th key={text} scope="col">
              {text}
            </th>
          ))}
          <th aria-label={t('Review', 'Проверка')} />
        </tr>
      </thead>
      <tbody>
        {Array.from(entries, ([id, tasks]) => {
          const dates = Array.from(new Set(tasks.map((task) => day(task.date!))))
          const room = rooms.find((r) => r.url === id)
          const link = room && meetingLink(room.url)
          const open = expanded === id
          const label = room
            ? rooms
                .filter((r) => r.url === id)
                .map((r) => r.label)
                .join(' / ')
            : dates[0]
          return (
            <Fragment key={id}>
              <tr>
                <th scope="row">
                  <button
                    type="button"
                    className="cr-show"
                    aria-expanded={open}
                    onClick={() => toggle(id)}
                  >
                    {label}
                  </button>
                  {room && <small>{dates.join(' · ')}</small>}
                </th>
                {link ? (
                  <>
                    <td data-field={headers[1]}>{tasks.length}</td>
                    <td className="cr-address">
                      <Link2 size={14} /> <span>{link.url.replace(/^https:\/\//, '')}</span>
                      <small>
                        {saved ? t('Saved', 'Сохранено') : t('Empty', 'Пусто')} → {meetingName(link, ru)}
                      </small>
                    </td>
                  </>
                ) : (
                  <>
                    {[0, 1].map((i) => (
                      <td key={i} data-field={headers[i + 1]}>
                        {tasks[i] ? (
                          <span className="cr-period">
                            <i style={{ backgroundColor: color }} />
                            {period(tasks[i])}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                    ))}
                    <td data-field={headers[3]}>
                      {asDuration(
                        tasks.reduce((n, r) => n + r.duration, 0),
                        ru,
                      )}
                    </td>
                  </>
                )}
                <td className="cr-more">
                  {link && saved ? (
                    <JoinMeeting link={link} />
                  ) : (
                    <button
                      type="button"
                      className={link ? 'cr-action' : ''}
                      aria-label={t('Review ', 'Проверить ') + label}
                      aria-expanded={open}
                      onClick={() => toggle(id)}
                    >
                      {link ? t('Review', 'Проверить') : <ChevronRight size={15} />}
                    </button>
                  )}
                </td>
              </tr>
              {open && (
                <tr className="cr-details">
                  <td colSpan={headers.length + 1}>
                    {tasks.map((task) => (
                      <div key={task.id}>
                        {room && <small>{day(task.date!)}</small>}
                        {detail(task)}
                      </div>
                    ))}
                  </td>
                </tr>
              )}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )
}
