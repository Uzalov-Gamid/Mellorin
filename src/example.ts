import { type Day, type Snapshot, type Layer, empty, newTask, monday, sumDays, MARKS } from './model'

// A separate, in-memory workspace. No examples are ever written to the personal database.
export function example(anchor: Day, ru: boolean): Snapshot {
  const s = empty(ru)
  const first = monday(anchor)
  const c = (en: string, r: string) => (ru ? r : en)
  s.lists.push({ id: 'wellbeing', title: c('Health', 'Здоровье'), mark: MARKS[3], role: 'sport' })
  s.lists.push({ id: 'travel', title: c('Travel', 'В дороге'), mark: MARKS[4], role: 'routine' })
  const add = (
    day: number,
    hour: number,
    duration: number,
    title: string,
    r: string,
    list = 'inbox',
    layer: Layer = 1,
    event = false,
  ) => {
    const task = newTask(
      list,
      day < 0 ? null : sumDays(first, day),
      hour < 0 ? null : hour * 60,
      c(title, r),
      layer,
      event ? 'event' : 'task',
    )
    task.duration = duration
    s.tasks.push(task)
    return task
  }
  add(0, 9, 45, 'Plan the week', 'План на неделю', 'work').done = true
  add(0, 10.5, 90, 'Design review', 'Обсуждение дизайна', 'work', 1, true)
  add(0, 13, 45, 'Lunch with Jo', 'Обед с друзьями', 'inbox', 1, true)
  add(0, 15, 120, 'Sketch a new idea', 'Эскиз нового проекта', 'study')
  add(1, 8.5, 60, 'Morning run', 'Утренняя пробежка', 'wellbeing', 1, true)
  add(1, 10.25, 90, 'Write project brief', 'Описание проекта', 'work')
  add(1, 13.5, 60, 'Coffee with Lea', 'Кофе с коллегой', 'inbox', 2, true)
  add(1, 16, 75, 'Spanish class', 'Испанский язык', 'study', 1, true)
  add(2, 9, 90, 'Sketchbook', 'Рисование', 'study')
  add(2, 11, 45, 'Weekly check-in', 'Встреча команды', 'work', 1, true).rule = 'FREQ=WEEKLY'
  add(2, 13, 45, 'Pick up a parcel', 'Забрать посылку')
  add(2, 14.5, 90, 'Online workshop', 'Онлайн-лекция', 'study', 2, true)
  add(2, 14.5, 30, 'Commute', 'Дорога', 'travel', 1, true)
  add(2, 15, 90, 'Gym', 'Зал', 'wellbeing', 1, true)
  add(2, 16.5, 30, 'Commute', 'Дорога', 'travel', 1, true)
  add(3, -1, 60, 'Book tickets', 'Купить билеты')
  add(3, 10, 120, 'Prepare slides', 'Подготовить слайды', 'work')
  add(3, 12.5, 60, 'Lunch by the park', 'Обед в парке', 'inbox', 1, true)
  add(3, 15, 90, 'Team demo', 'Показ проекта', 'work', 1, true)
  add(4, 9, 60, 'Yoga', 'Йога', 'wellbeing', 1, true)
  add(4, 10.5, 105, 'Finish the draft', 'Закончить черновик', 'work')
  add(4, 14, 60, 'Read a chapter', 'Прочитать главу', 'study')
  add(4, 16, 90, 'Museum visit', 'Поход в музей', 'inbox', 1, true)
  add(5, 10, 90, 'Farmers market', 'Поездка на рынок')
  add(5, 14.5, 120, 'Cycling', 'Велопрогулка', 'wellbeing', 1, true)
  add(6, 11.5, 90, 'Brunch', 'Поздний завтрак', 'inbox', 1, true)
  add(6, 16, 60, 'Reflect on the week', 'Итоги недели', 'study')
  add(-1, -1, 45, 'Brainstorm ideas', 'Собрать идеи', 'work').priority = 2
  add(-1, -1, 30, 'Call the dentist', 'Позвонить в клинику')
  add(-1, -1, 60, 'Practice Spanish', 'Повторить испанский', 'study')
  const work = s.lists.find((l) => l.id === 'work')!
  work.sections = [
    { id: 'prep', title: c('Preparation', 'Подготовка') },
    { id: 'sync', title: c('Team meetings', 'Встречи команды') },
  ]
  work.view = { details: true, completed: true, width: 282 }
  const [week, design, brief, standup, slides, demo, draft, ideas] = s.tasks.filter(
    (v) => v.list === work.id,
  )
  standup.meetingUrl = 'https://my.mts-link.ru/j/MellorinExample/00000000000'
  for (const entry of [design, standup, demo]) entry.section = 'sync'
  for (const entry of [brief, slides, draft]) entry.section = 'prep'
  week.rank = 2
  ideas.notes = c(
    'Collect examples of useful onboarding screens.',
    'Подобрать примеры с понятным первым экраном.',
  )
  ideas.tags = [c('ideas', 'идеи')]
  design.notes =
    c('Compare the two layouts on a small screen.', 'Сравнить два варианта на небольшом экране.') +
    '\nhttps://meet.google.com/aaa-aaaa-aaa'
  brief.notes = c(
    'Who will use the project and which problem does it solve?',
    'Кто будет пользоваться проектом и какую задачу он решает?',
  )
  brief.checks = [
    { id: 'audience', title: c('Audience', 'Аудитория'), done: true },
    { id: 'scope', title: c('First version', 'Первая версия'), done: false },
  ]
  slides.tags = [c('demo', 'показ')]
  draft.priority = 3
  demo.notes = c(
    'Show the main flow and answer questions.',
    'Показать основной сценарий и ответить на вопросы.',
  )
  s.settings[0].onscreen = false
  if (typeof window !== 'undefined' && window.innerWidth < 680) s.settings[0].mode = 'day'
  return s
}
