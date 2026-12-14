// Stable namespaced IDs keep imports repeatable after edits. They do not
// depend on mutable labels, project names, ordering, or the user's account.
export function localId(kind: string, ...keys: string[]) {
  const data = JSON.stringify(keys)
  let a = 0x811c9dc5,
    b = 0x9e3779b9
  for (let i = 0; i < data.length; i++) {
    a = Math.imul(a ^ data.charCodeAt(i), 0x01000193)
    b = Math.imul(b ^ data.charCodeAt(i), 0x85ebca6b)
  }
  return (
    'legacy-' +
    kind +
    '-' +
    (a >>> 0).toString(16).padStart(8, '0') +
    (b >>> 0).toString(16).padStart(8, '0')
  )
}
// Imported text stays plain. Strip external destinations and common credentials
// even if someone copied them into a task description instead of a metadata field.
export function legacyText(value: unknown, limit: number): string {
  if (typeof value !== 'string') return ''
  return value
    .replace(/\u0000/g, '')
    .replace(/(?:[a-z][a-z\d+.-]{0,31}:\/\/|www\.|mailto:|data:)[^\s<>"']+/giu, '[…]')
    .replace(/\b[A-Z0-9._%+-]{1,128}@[A-Z0-9.-]{1,256}\.[A-Z]{2,}\b/gi, '[…]')
    .replace(/\bbearer\s+[^\s"',}]+/gi, '[…]')
    .replace(
      /\b(?:(?:access[_-]?token|refresh[_-]?token|token|password|api[_-]?key|authorization|cookie|secret|account(?:id)?|username)["']?\s*[:=]\s*["']?)[^\s"'&,}]+/gi,
      '[…]',
    )
    .trim()
    .slice(0, limit)
    .trimEnd()
}
