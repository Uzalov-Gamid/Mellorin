import type { Day, Occurrence, Snapshot, Task, List, Smart } from './model'

export type TaskActions = {
  notifyPermission?: () => void
  open: (o: Occurrence) => void
  complete: (o: Occurrence) => void
  arrange: (list?: List) => void
  compose: (initial: Partial<Task>) => void
  quickCreate: (initial?: Partial<Task>) => void
  capture: (task: Task) => void
  menu: (o: Occurrence, x: number, y: number) => void
  inspect: (o: Occurrence) => void
  selectDate: (d: Day) => void
  jump: (o: Occurrence) => void
  browse: (list?: string, smart?: Smart, query?: string) => void
  bulk: (items: Occurrence[]) => void
  commit: (next: Snapshot, message: string) => void
  update: (next: Snapshot) => void
  editList: (l?: List) => void
  find: () => void
  toggleSide: () => void
  undo: () => void
  redo: () => void
}
