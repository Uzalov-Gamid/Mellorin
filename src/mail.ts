export type MailProvider = 'google' | 'microsoft' | 'imap'
export type RemoteFolder = 'inbox' | 'sent' | 'archive' | 'drafts' | 'trash' | 'spam' | 'starred' | 'all'
export type MailFolder = Exclude<RemoteFolder, 'all' | 'starred'> | 'hidden'
export type MailSync = { cursor?: string; count: number; total?: number; finished?: number }
export type MailAccount = {
  pages?: Partial<Record<RemoteFolder, MailSync>>
  id: string
  address: string
  provider: MailProvider
  name?: string
  lastSync?: string
  error?: string
  localOnly?: boolean
  // null means restored from Keychain attributes with no cached capability.
  // Older caches predate read-only mode and required verified SMTP.
  readOnly?: boolean | null
  gmailAppPassword?: boolean
}
// Untrusted display data. Only the isolated reader may render these fields.
// Search, tasks, drafts, and agent context continue to use body.
export type MailPresentation = {
  html?: string
  inlineImages?: { cid: string; src: string }[]
}
export type MailMessage = MailPresentation & {
  id: string
  subject?: string
  // IMAP UIDs are folder-specific. Keep id stable for task and removal links.
  remoteId?: string
  remoteFolder?: RemoteFolder
  remoteStarred?: boolean
  alsoInbox?: boolean
  unread?: boolean
  previewOnly?: boolean
  fromName: string
  from: string
  to: string
  body: string
  date: string
  outgoing?: boolean
  removed?: { folder: 'hidden' | 'trash'; at: number }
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
  localFolder?: boolean
  localStar?: boolean
  localRead?: boolean
  draft?: string
  draftFromId?: string
  taskId?: string
  requestTasks?: Record<string, string>
  providerThreadId?: string
  dismissedRequestIds?: string[]
  previousFolder?: MailFolder
  trashedAt?: number
  // Only present on a projected, individually removed message.
  originalThreadId?: string
}
export type ImapCredentials = {
  address: string
  password: string
  imapHost: string
  imapPort: number
} & ({ readOnly: true } | { readOnly?: false; smtpHost: string; smtpPort: number })
export type MailSettings = { defaultAccountId?: string; chatEnabled: boolean; briefAccountIds: string[] }
export type MailFocus = {
  threadId?: string
  mode?: 'accounts' | 'reply' | 'message' | 'inbox' | 'setup' | 'review'
  reconnectId?: string
}
export type MailData = { accounts: MailAccount[]; threads: MailThread[]; settings: MailSettings }
export type MailStore = MailData & {
  history?: {
    open: (folder: RemoteFolder, accountId?: string, force?: boolean) => Promise<boolean>
    loading: (folder: RemoteFolder, accountId?: string) => boolean
    issue: (folder: RemoteFolder, accountId?: string) => string
    read: (accountId: string, message: MailMessage) => Promise<string>
  }
  busy: boolean
  error: string
  clearError: () => void
  ready: Record<MailProvider, boolean>
  googleImported: boolean
  importGoogleClient: () => Promise<boolean>
  openProviderSetup: (target: 'appPassword' | 'oauth' | 'api' | 'mailRuPassword') => Promise<boolean>
  demo: boolean
  focus: MailFocus
  setFocus: (next: MailFocus) => void
  markRead: (id: string, read?: boolean) => void
  star: (id: string, starred: boolean) => void
  move: (id: string, folder: MailFolder) => void
  removeMessage: (threadId: string, messageId: string, folder: 'hidden' | 'trash') => Promise<boolean>
  dismissRequest: (threadId: string, requestId: string, dismiss: boolean) => void
  restoreMessage: (entry: MailThread) => Promise<boolean>
  saveDraft: (id: string, text: string, fromId?: string) => void
  sendReply: (
    id: string,
    text: string,
    fromId: string | undefined,
    review: { id: string; to: string },
  ) => Promise<boolean>
  updateSettings: (patch: Partial<MailSettings>) => void
  disconnect: (id: string) => Promise<boolean>
  enableSending: (id: string) => Promise<boolean>
  signIn: (provider: MailProvider, clientId?: string, accountId?: string) => Promise<boolean>
  connectImap: (
    credentials: ImapCredentials,
    accountId?: string,
    onSmtpFailure?: () => void,
  ) => Promise<boolean>
  refresh: (accountId?: string) => Promise<boolean>
  importFiles: (files: File[]) => Promise<boolean>
  linkTask: (id: string, taskId: string, requestId?: string) => void
}
