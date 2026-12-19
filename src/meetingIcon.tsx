import { useId } from 'react'

// Keep calendar artwork local, including when a meeting link is just a draft.
export function MeetingIcon({ provider }: { provider: string }) {
  const id = useId()
  return (
    <svg aria-hidden="true" className="meeting-icon" viewBox="0 0 32 32">
      {mark(provider, id)}
    </svg>
  )
}

function mark(provider: string, id: string) {
  switch (provider) {
    case 'Google Meet':
      return (
        <>
          <circle cx="16" cy="16" r="16" fill="white" />
          <path fill="#ea4335" d="M4.5 12 10 6.5V12Z" />
          <path fill="#4285f4" d="M4.5 12H10v9H4.5Z" />
          <path fill="#1967d2" d="M4.5 20H10v5.5H7a2.5 2.5 0 0 1-2.5-2.5Z" />
          <path fill="#fbbc04" d="M10 6.5h10.5q2.5 0 2.5 2.5v3l-5.5 4v-4H10Z" />
          <path
            fill="#34a853"
            d="M10 20h7.5v-4l5.5-4 3.5-2.8q1.5-1.1 1.5.8v12q0 1.9-1.5.8L23 20v3q0 2.5-2.5 2.5H10Z"
          />
          <path fill="#188038" d="M17.5 16 23 12v8Z" />
        </>
      )
    case 'Zoom':
      return (
        <>
          <circle cx="16" cy="16" r="16" fill="#2875f4" />
          <path
            fill="white"
            d="M6 9.8h9.5a3.6 3.6 0 0 1 3.6 3.6v8a.8.8 0 0 1-.8.8H8.8a3.6 3.6 0 0 1-3.6-3.6v-8a.8.8 0 0 1 .8-.8ZM21 13.8l4.8-3.7q1.1-.8 1.1.6v10.6q0 1.4-1.1.6L21 18.2Z"
          />
        </>
      )
    case 'Microsoft Teams':
      return (
        <>
          <defs>
            <linearGradient id={id} x2="75%" y2="100%">
              <stop stopColor="#92bbff" />
              <stop offset="1" stopColor="#7053ee" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="16" fill="white" />
          <circle cx="13.8" cy="8" r="4" fill={`url(#${id})`} />
          <circle cx="23.3" cy="9.8" r="3.5" fill={`url(#${id})`} />
          <path fill="#5544ca" d="M17 14h7a4 4 0 0 1 4 4v4a5 5 0 0 1-5 5h-6Z" />
          <rect x="7" y="12.8" width="13.2" height="14.2" rx="3.8" fill={`url(#${id})`} />
          <rect x="3.2" y="15" width="12" height="11" rx="2.4" fill="#403abc" />
          <path stroke="white" strokeWidth="2.1" d="M5.9 18H12.5M9.2 18v6" />
        </>
      )
    case 'МТС Линк':
      return (
        <>
          <circle cx="16" cy="16" r="16" fill="#ff0032" />
          <path
            fill="white"
            d="M6 6h5.3v13q0 1.7 1.7 1.7h13V26H13a7 7 0 0 1-7-7ZM13.6 6h5.3v7.1H26v5.3h-7.5a4.9 4.9 0 0 1-4.9-4.9Z"
          />
        </>
      )
    case 'Яндекс Телемост':
      return (
        <>
          <circle cx="16" cy="16" r="16" fill="#4bec91" />
          <path fill="#191919" d="M12 6h8a9 9 0 0 1 6.3 15.4L19 28v-4h-7a9 9 0 0 1 0-18Z" />
          <circle cx="11.6" cy="15" r="4.6" fill="none" stroke="white" strokeWidth="2.2" />
          <circle cx="23.8" cy="15" r="1.8" fill="#5cff61" />
        </>
      )
    case 'СалютДжаз':
      return (
        <>
          <circle cx="16" cy="16" r="16" fill="#232e3b" />
          <g fill="none" strokeLinecap="round">
            <path stroke="#27cafa" strokeWidth="2.05" d="M23 26a12.2 12.2 0 0 1-16-18" />
            <path stroke="#198ffc" strokeWidth="2.05" d="M9 6a12.2 12.2 0 0 1 16 18" />
            <path stroke="#50e94b" strokeWidth="1.65" d="M7.5 16a8.5 8.5 0 0 1 17 0" />
            <path stroke="#1692cd" strokeWidth="1.65" d="M7.5 16a8.5 8.5 0 0 0 17 0" />
          </g>
          <circle cx="16" cy="16" r="5.6" fill="#0b1220" />
          <circle cx="17.6" cy="14.4" r="2.5" fill="#49669b" />
          <circle cx="25.4" cy="6.6" r="2.7" fill="#59e733" />
        </>
      )
    case 'Webex':
      return (
        <>
          <defs>
            <linearGradient id={id}>
              <stop stopColor="#11dcfa" />
              <stop offset=".5" stopColor="#008d9f" />
              <stop offset="1" stopColor="#61e954" />
            </linearGradient>
          </defs>
          <circle cx="16" cy="16" r="16" fill="white" />
          <g fill="none" strokeLinecap="round" strokeWidth="5.2">
            <path stroke="#2443c9" d="M6 13q3-5 6-2" />
            <path stroke={`url(#${id})`} d="M5 12.6C6 23 12 26 16 16s7-6.5 8.7-3" />
            <path stroke="#2754ed" d="M9.4 9.5Q13 8 16 16c3.5 10 10 7.5 11-2.8" />
          </g>
        </>
      )
    case 'Jitsi Meet':
      return (
        <>
          <circle cx="16" cy="16" r="16" fill="#119ed5" />
          <path
            fill="none"
            stroke="white"
            strokeWidth="1.85"
            strokeLinejoin="round"
            strokeLinecap="round"
            d="M21 3.8c1 5-6 2.7-6 7.6-4.5 1-6.4 4-5.2 7.7-4.2.1-4.6 4.6-1.7 9 0-4.4 3.7-4.7 5-6.1 6.1 2.2 11.6-2.7 10.8-8.6-.3-2-1.9-2.8-3.3-2.1 1.4-2.2 2.1-4.8.4-7.5ZM15 11.4q.8 4 5.6-.1m-7.5 10.7q-2.5-1-3.3-2.9M12 16q4-3 9.7 1.8Q18 19.7 12 16Z"
          />
        </>
      )
    default:
      return (
        <>
          <circle cx="16" cy="16" r="16" fill="#505967" />
          <g fill="none" stroke="white" strokeWidth="2.2" strokeLinejoin="round">
            <rect x="6" y="10" width="13" height="12" rx="2.5" />
            <path d="m19 14 6.5-3.5v11L19 18Z" />
          </g>
        </>
      )
  }
}
