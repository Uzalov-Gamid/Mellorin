import { useEffect, useRef, useState } from 'react'
import { Image as Picture, Trash2 } from 'lucide-react'
import { useText } from './ui'
import './profile.css'

const key = 'mellorin.profile.v1'
type Value = { name: string; photo?: string }
function initial(demo: boolean): Value {
  if (demo) return { name: 'Jamie Lee' }
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (typeof saved?.name === 'string')
      return {
        name: saved.name.slice(0, 100),
        photo:
          typeof saved.photo === 'string' && saved.photo.startsWith('data:image/jpeg;base64,')
            ? saved.photo
            : undefined,
      }
  } catch {
    /* Defaults also work when web storage is unavailable. */
  }
  return { name: '' }
}
export function useLocalProfile(demo: boolean) {
  const [value, setValue] = useState(() => initial(demo))
  const [error, setError] = useState(false)
  useEffect(() => {
    if (demo) return
    function sync(e: StorageEvent) {
      if (e.key === key) setValue(initial(false))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [demo])
  function change(patch: Partial<Value>) {
    setValue((old) => ({ ...old, ...patch }))
  }
  useEffect(() => {
    if (demo) return
    try {
      if (value.name || value.photo) localStorage.setItem(key, JSON.stringify(value))
      else if (localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(value))
      setError(false)
    } catch {
      setError(true)
    }
  }, [value, demo])
  return { ...value, change, error }
}
export type LocalProfile = ReturnType<typeof useLocalProfile>
export function Avatar({ profile }: { profile: LocalProfile }) {
  const initials = profile.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => Array.from(p)[0] ?? '')
    .join('')
    .toLocaleUpperCase()
  return (
    <span aria-hidden className="identity-avatar">
      {profile.photo ? <img alt="" src={profile.photo} /> : initials || 'M'}
    </span>
  )
}
export function ImagePicker({ profile }: { profile: LocalProfile }) {
  const { t } = useText()
  const [options, show] = useState(false)
  const [warning, warn] = useState('')
  const trigger = useRef<HTMLButtonElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const choice = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!options) return
    choice.current?.focus()
    const outside = (e: Event) => {
      if (!root.current?.contains(e.target as Node)) show(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [options])
  async function pick(file: File) {
    warn('')
    try {
      if (file.size > 8 * 1024 * 1024 || !/^image\/(png|jpeg|webp)$/.test(file.type)) throw Error()
      const image = await createImageBitmap(file)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 192
        const ctx = canvas.getContext('2d')!
        const side = Math.min(image.width, image.height)
        ctx.fillStyle = '#252527'
        ctx.fillRect(0, 0, 192, 192)
        ctx.drawImage(
          image,
          (image.width - side) / 2,
          (image.height - side) / 2,
          side,
          side,
          0,
          0,
          192,
          192,
        )
        profile.change({ photo: canvas.toDataURL('image/jpeg', 0.9) })
      } finally {
        image.close()
      }
    } catch {
      warn(t('Choose a JPG, PNG or WebP under 8 MB.', 'Выберите JPG, PNG или WebP до 8 МБ.'))
    }
  }
  return (
    <div
      ref={root}
      className="identity-image"
      onKeyDown={(e) => {
        if (options && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          show(false)
          trigger.current?.focus()
        }
      }}
    >
      <input
        hidden
        ref={field}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void pick(file)
        }}
      />
      <button
        type="button"
        className="pref-secondary"
        ref={trigger}
        aria-expanded={options}
        onClick={() => show(!options)}
      >
        <Picture size={15} />
        {t('Change image', 'Изменить фото')}
      </button>
      {options && (
        <div className="photo-options" onMouseDown={(e) => e.preventDefault()}>
          <button
            ref={choice}
            onClick={() => {
              show(false)
              trigger.current?.focus()
              field.current?.click()
            }}
          >
            <Picture />
            {t('Choose image…', 'Выбрать фото…')}
          </button>
          <button
            disabled={!profile.photo}
            onClick={() => {
              profile.change({ photo: undefined })
              warn('')
              show(false)
              trigger.current?.focus()
            }}
          >
            <Trash2 />
            {t('Remove image', 'Убрать фото')}
          </button>
        </div>
      )}
      {(warning || profile.error) && (
        <small role="alert">
          {warning || t('Cannot save profile.', 'Не удалось сохранить профиль.')}
        </small>
      )}
    </div>
  )
}
