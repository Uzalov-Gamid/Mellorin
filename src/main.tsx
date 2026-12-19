import { createRoot } from 'react-dom/client'
import App from './App'
import { load } from './storage'
import './theme.css'
import './styles.css'
import './calendar.css'
import './lists.css'
import './desktop.css'
import './selectFields.css'
import './choices.css'
import './workspace.css'
const root = createRoot(document.getElementById('root')!)
const russian = navigator.language.toLowerCase().startsWith('ru')
async function start() {
  try {
    const initial = await load(russian)
    if (!initial.revision && window.innerWidth < 680) initial.data.settings[0].mode = 'day'
    root.render(<App initial={initial} />)
  } catch {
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
