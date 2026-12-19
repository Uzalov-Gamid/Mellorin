// Move an unscheduled item into a free slot on the time grid.
export function ArrangeTasksIcon() {
  return (
    <svg
      aria-hidden="true"
      data-icon="arrange-tasks"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="3.5" width="13" height="6" rx="1.5" />
      <rect x="11" y="14.5" width="10" height="6" rx="1.5" />
      <path d="M3 13v3a1.5 1.5 0 0 0 1.5 1.5H8m-2.5-2.6L8 17.5l-2.5 2.6" />
    </svg>
  )
}
