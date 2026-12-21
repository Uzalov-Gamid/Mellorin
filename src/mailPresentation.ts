// Email styles are parsed by the browser in an unattached declaration /
// constructed stylesheet. Only approved presentation properties are copied.
// No raw style text from a letter is attached to any document.
const presentation =
  /^(?:color|background(?:-color|-size|-position(?:-[xy])?|-repeat|-clip|-origin|-image)?|display|visibility|opacity|float|clear|box-sizing|box-shadow|border(?:-(?:top|right|bottom|left|width|style|color|collapse|spacing|radius)){0,3}|outline(?:-width|-style|-color)?|(?:margin|padding)(?:-(?:top|right|bottom|left|inline|block))?|(?:min-|max-)?(?:width|height)|font(?:-size|-family|-weight|-style|-variant|-stretch)?|line-height|letter-spacing|vertical-align|direction|white-space|overflow(?:-x|-y|-wrap)?|word-(?:break|spacing|wrap)|text-(?:align|transform|decoration(?:-color|-line|-style)?|indent|shadow|overflow)|table-layout|caption-side|empty-cells|list-style-type|object-fit|object-position|gap|order|flex(?:-wrap|-grow|-direction|-shrink|-basis|-flow)?|align-(?:items|self|content)|justify-content|transform(?:-origin)?|animation(?:-name|-duration|-delay|-timing-function|-iteration-count|-direction|-fill-mode|-play-state)?|-webkit-text-size-adjust)$/
const functions =
  /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix|calc|min|max|clamp|linear-gradient|radial-gradient|repeating-linear-gradient|translate[xyz]?|translate3d|scale[xyz]?|rotate[xyz]?|skew[xy]?|cubic-bezier|steps)$/i
function safeValue(v: string) {
  if (v.length > 1500 || /[\\{};@<>]/.test(v) || v.includes('/*')) return false
  if (!v.includes('(')) return true
  for (const match of v.matchAll(/(?:^|[^-\w])([-\w]+)\s*\(/g))
    if (!functions.test(match[1])) return false
  return true
}
type ImageCallback = (src: string) => void
function copyStyle(from: CSSStyleDeclaration, to: CSSStyleDeclaration, background?: ImageCallback) {
  for (let i = 0; i < Math.min(96, from.length); i++) {
    const name = from.item(i)
    if (!presentation.test(name)) continue
    const value = from.getPropertyValue(name)
    if (!safeValue(value)) continue
    // A letter has no intrinsic viewport height. Ignore layout declarations
    // that would let sizing the reader resize its own contents.
    if (
      /\d(?:d|s|l)?v(?:h|b|min|max)\b/i.test(value) ||
      (/^(?:min-|max-)?height$/.test(name) && value.includes('%'))
    )
      continue
    to.setProperty(name, value, from.getPropertyPriority(name))
  }
  const match = from.backgroundImage.match(/^url\(["']?([^"']+)["']?\)$/i)
  if (match) background?.(match[1])
}

export function messageStyles(doc: Document) {
  const temp = doc.createElement('span').style
  const style = doc.createElement('style')
  doc.head.append(style)
  const sheet = style.sheet
  let budget = 1200
  function rules(list: CSSRuleList, dst: CSSStyleSheet | CSSMediaRule, level = 0) {
    for (const rule of list) {
      if (--budget < 0) return
      try {
        if (rule instanceof CSSStyleRule) {
          if (rule.selectorText.length > 1024 || /:has\(|:visited|[{}@<>\\]/i.test(rule.selectorText))
            continue
          const at = dst.insertRule(rule.selectorText + '{}', dst.cssRules.length)
          copyStyle(rule.style, (dst.cssRules[at] as CSSStyleRule).style)
        } else if (
          rule instanceof CSSMediaRule &&
          level < 2 &&
          /^[\w\s:(),.-]{1,256}$/.test(rule.conditionText)
        ) {
          const at = dst.insertRule('@media ' + rule.conditionText + '{}', dst.cssRules.length)
          rules(rule.cssRules, dst.cssRules[at] as CSSMediaRule, level + 1)
        } else if (rule instanceof CSSKeyframesRule && /^[-\w]{1,80}$/.test(rule.name)) {
          const at = dst.insertRule('@keyframes ' + rule.name + '{}', dst.cssRules.length)
          const target = dst.cssRules[at] as CSSKeyframesRule
          for (const k of rule.cssRules) {
            if (--budget < 0) return
            const frame = k as CSSKeyframeRule
            target.appendRule(frame.keyText + '{}')
            copyStyle(
              frame.style,
              (target.cssRules[target.cssRules.length - 1] as CSSKeyframeRule).style,
            )
          }
        }
      } catch {
        /* Ignore individual unsupported email-client CSS rules. */
      }
    }
  }
  return {
    inline(el: HTMLElement, value: string, background: ImageCallback) {
      temp.cssText = value.slice(0, 12288)
      copyStyle(temp, el.style, background)
    },
    css(value: string) {
      if (!sheet || budget <= 0 || !value.trim()) return
      try {
        const input = new CSSStyleSheet()
        input.replaceSync(value.slice(0, 100000))
        rules(input.cssRules, sheet)
      } catch {
        /* Inline styling still works in older WebViews. */
      }
    },
  }
}
