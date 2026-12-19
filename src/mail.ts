export type MailProvider = 'google' | 'microsoft' | 'imap'
export type MailFolder = 'inbox' | 'archive' | 'spam' | 'trash' | 'sent'
export type MailAccount = {
  id: string
  address: string
  provider: MailProvider
  name?: string
  lastSync?: string
  error?: string
  localOnly?: boolean
}
export type MailMessage = {
  id: string
  fromName: string
  from: string
  to: string
  body: string
  date: string
  outgoing?: boolean
  messageId?: string
  replyTo?: string
}
export type MailThread = {
  id: string
  accountId: string
  subject: string
  messages: MailMessage[]
  unread: boolean
  starred: boolean
  folder: MailFolder
  draft?: string
  draftFromId?: string
  taskId?: string
  providerThreadId?: string
}
export type ImapCredentials = {
  address: string
  password: string
  imapHost: string
  imapPort: number
  smtpHost: string
  smtpPort: number
}
export type MailSettings = { defaultAccountId?: string; chatEnabled: boolean; briefAccountIds: string[] }
export type MailFocus = {
  threadId?: string
  mode?: 'accounts' | 'reply' | 'message' | 'inbox' | 'setup'
}
export type MailData = { accounts: MailAccount[]; threads: MailThread[]; settings: MailSettings }
export type MailStore = MailData & {
  busy: boolean
  error: string
  clearError: () => void
  ready: Record<MailProvider, boolean>
  googleImported: boolean
  importGoogleClient: () => Promise<boolean>
  openGoogleSetup: (target: 'appPassword' | 'oauth' | 'api') => Promise<boolean>
  demo: boolean
  focus: MailFocus
  setFocus: (next: MailFocus) => void
  markRead: (id: string, read?: boolean) => void
  star: (id: string, starred: boolean) => void
  move: (id: string, folder: MailFolder) => void
  saveDraft: (id: string, text: string, fromId?: string) => void
  sendReply: (
    id: string,
    text: string,
    fromId: string | undefined,
    review: { id: string; to: string },
  ) => Promise<boolean>
  updateSettings: (patch: Partial<MailSettings>) => void
  disconnect: (id: string) => Promise<boolean>
  signIn: (provider: MailProvider, clientId?: string, accountId?: string) => Promise<boolean>
  connectImap: (credentials: ImapCredentials, accountId?: string) => Promise<boolean>
  refresh: (accountId?: string) => Promise<boolean>
  importFiles: (files: File[]) => Promise<boolean>
  linkTask: (id: string, taskId: string) => void
}
