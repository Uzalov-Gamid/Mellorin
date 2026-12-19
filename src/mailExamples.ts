import type { MailData, MailMessage, MailThread } from './mail'
import { today, sumDays } from './model'

// Only the disposable example week receives these conversations.
export function exampleMail(): MailData {
  const day = today()
  const at = (d: number, time: string) => new Date(sumDays(day, -d) + 'T' + time + ':00').toISOString()
  const accounts = [
    {
      id: 'desk',
      address: 'jamie@example.org',
      provider: 'google' as const,
      name: 'Google',
      lastSync: at(0, '10:46'),
    },
    {
      id: 'home',
      address: 'home@example.net',
      provider: 'imap' as const,
      name: 'Mail.ru',
      lastSync: at(0, '10:46'),
    },
  ]
  const rows: [string, string, string, number, number, string, boolean?, boolean?][] = [
    [
      'Alex Morgan',
      'Slides for Friday’s demo',
      'Hi Jamie,\n\nCould you send me the slides before Friday? I’d like to cover three things in the demo.\n\n• Show the day in the calendar.\n• Join an online meeting from a calendar card.\n• Drag a task from a list onto the calendar.\n\nPlease confirm you got this message.\n\nThanks,\nAlex',
      0,
      0,
      '10:32',
      true,
    ],
    [
      'Lea Evans',
      'Calendar review',
      'The weekly view looks good. I left two notes about the overlapping events. Could you review them today?',
      0,
      0,
      '10:08',
      true,
      true,
    ],
    [
      'City Library',
      'Two books due this week',
      'Your copies of Design Systems and Grid Systems are due on April 20.',
      1,
      0,
      '09:41',
      true,
    ],
    [
      'Noah Reed',
      'Updated copy for the studio site',
      'I’ve shortened the opening paragraph and updated the team page.',
      0,
      0,
      '09:15',
    ],
    ['Studio North', 'Design handoff', 'The export folder is ready for the team.', 0, 0, '08:24'],
    [
      'Maya Brooks',
      'Wednesday’s team sync',
      'Let’s use the first ten minutes to review the project brief.',
      0,
      1,
      '18:46',
      true,
    ],
    [
      'Milo Chen',
      'Print samples',
      'I picked up the proofs this afternoon. We can compare them tomorrow.',
      0,
      1,
      '17:03',
    ],
    [
      'Spanish Club',
      'Thursday conversation group',
      'This week we’ll meet in the reading room on the second floor.',
      1,
      1,
      '15:20',
      true,
    ],
    [
      'Olivia Park',
      'Research interviews',
      'I’ve grouped the notes by topic and highlighted the open questions.',
      0,
      1,
      '13:07',
      false,
      true,
    ],
    [
      'Parcel Desk',
      'Ready for collection',
      'Your package is ready at the pickup point until Saturday.',
      1,
      1,
      '11:40',
    ],
    [
      'Elliot West',
      'Workshop notes',
      'Here are the topics we agreed to revisit during the next session.',
      0,
      2,
      '16:32',
      true,
    ],
    [
      'City Gallery',
      'Exhibition opening',
      'Doors open at 18:00 on Friday. Bring your reservation to the front desk.',
      1,
      2,
      '14:05',
    ],
    [
      'Alex Morgan',
      'Project brief',
      'The new structure works for me. Let’s share it at our next meeting.',
      0,
      2,
      '10:15',
    ],
  ]
  const threads: MailThread[] = rows.map(
    ([fromName, subject, body, index, d, time, unread = false, starred = false], n) => {
      const account = accounts[index]
      const from = fromName.split(' ')[0].toLowerCase() + '@example.com'
      const message: MailMessage = {
        id: 'message-' + n,
        fromName,
        from,
        to: account.address,
        body,
        date: at(d, time),
      }
      const messages =
        n === 0
          ? [
              {
                ...message,
                id: 'first',
                body: 'Could we show the new workspace on Friday?',
                date: at(1, '16:40'),
              },
              {
                ...message,
                id: 'second',
                outgoing: true,
                fromName: 'Jamie Lee',
                from: account.address,
                to: from,
                body: 'Yes. Which parts should I include?',
                date: at(1, '17:18'),
              },
              message,
            ]
          : [message]
      return {
        id: 'thread-' + n,
        accountId: account.id,
        subject,
        messages,
        unread,
        starred,
        folder: 'inbox',
      }
    },
  )
  return {
    accounts,
    threads,
    settings: { defaultAccountId: 'desk', briefAccountIds: ['desk', 'home'], chatEnabled: true },
  }
}
