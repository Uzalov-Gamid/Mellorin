import { createRoot } from 'react-dom/client'
import App from './App'
import { load, native } from './storage'
import { invoke } from '@tauri-apps/api/core'
import { AccountContext, Welcome, ProfileUnavailable, type Account } from './Account'
import './theme.css'
import './styles.css'
import './calendar.css'
import './lists.css'
import './desktop.css'
import './selectFields.css'
import './choices.css'
import './workspace.css'
import './cardAppearance.css'
const root = createRoot(document.getElementById('root')!)
const russian = navigator.language.toLowerCase().startsWith('ru')
async function start() {
  let openingProfile = native
  try {
    const session = native ? await invoke<Account>('account_status') : null
    if (native && (!session || !['active', 'legacy'].includes(session.phase))) {
      if (!session || !['signup', 'login'].includes(session.phase)) throw new Error('account-storage')
      root.render(<Welcome signup={session.phase === 'signup'} ru={russian} done={start} />)
      return
    }
    openingProfile = false
    const initial = await load(russian)
    if (!initial.revision && window.innerWidth < 680) initial.data.settings[0].mode = 'day'
    root.render(
      <AccountContext.Provider value={session}>
        <App initial={initial} />
      </AccountContext.Provider>,
    )
  } catch (reason) {
    if (openingProfile) {
      root.render(
        <ProfileUnavailable ru={russian} busy={String(reason) === 'account-busy'} retry={start} />,
      )
      return
    }
    root.render(
      <div className="boot-error">
        <h2>Mellorin</h2>
        <p>
          {russian
            ? 'Не удалось прочитать календарь. Исходные данные сохранены.'
            : 'Could not read the calendar. No existing records were changed.'}
        </p>
        <button className="primary" onClick={start}>
          {russian ? 'Повторить' : 'Retry'}
        </button>
      </div>,
    )
  }
}
void start()
