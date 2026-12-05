export const DEFAULT_COLORS = {
  say: '#FFFFFF', low: '#E6E6E6', lower: '#BEBEBE', emote: '#C2A2DA', bang: '#FF69B4', money: '#88D67F', phone: '#FFFF00', call: '#FFFFFF', whisper: '#EDA841', whispercar: '#FFFF00', radio: '#1E90FF', other: '#FFFFFF',
}

// Other end of a phone call: "[PHONE] Name says: ..." (yellow in game)
const PHONE = /^\[\s*PHONE\s*\]\s*(.+?) (?:says|shouts|whispers|yells)\b/i
// Phone system messages that stay in the screenshot
const CALL = /^You have (?:hung up|picked up) the call/i
// Payment / bank messages, e.g. "You have withdrawn $5,000."
const MONEY = /^You (?:have (?:withdrawn|deposited|received|earned|been paid|paid|transferred|collected)|were paid|received|earned|paid)\b.*\$\s?\d/i

const TS = /^\[\d{1,2}:\d{2}:\d{2}\]\s*/
const BANG = /^\[!\]\s*/
const SAYS = /^(.+?) (says|shouts|whispers|yells)(?:\s*\[(low|lower)\])?(?:\s*\(to [^)]*\))?\s*:/i
// Radio / faction / department lines: "**[S: 1 CH: 2] ..." or "[Faction] ..."
const RADIO = /^(?:\*\*\[S:\s*.*CH:\s*.*\]|\[(?:Faction|Dep|Department|HQ|Dispatch|Radio|R|911|XM Radio)\])/i

let counter = 1
export const nid = () => counter++
export const bumpIds = (n) => { counter = Math.max(counter, n + 1) }

// Detect type and speaker from a line's text (no timestamp / [!] prefix)
export function detect(text) {
  if (/^\*\s/.test(text)) return { type: 'emote', name: null }
  const ph = text.match(PHONE)
  if (ph) return { type: 'phone', name: ph[1].trim() }
  if (CALL.test(text)) return { type: 'call', name: null }
  if (MONEY.test(text)) return { type: 'money', name: null }
  if (RADIO.test(text)) return { type: 'radio', name: null }
  const m = text.match(SAYS)
  if (m) {
    const car = /^\(Car\)\s+/i.test(m[1])
    const name = m[1].replace(/^\(Car\)\s+/i, '').replace(/^\[[^\]]*\]\s*/, '').trim()
    let type = m[3] ? m[3].toLowerCase() : 'say'
    if (!m[3] && /^whispers$/i.test(m[2])) type = car ? 'whispercar' : 'whisper' // orange; yellow when in a car
    return { type, name }
  }
  return { type: 'other', name: null }
}

export function parseLine(raw) {
  let s = raw.trim().replace(TS, '').trim()
  let bang = false
  if (BANG.test(s)) { bang = true; s = s.replace(BANG, '') }
  return { text: s, bang, ...detect(s) }
}

export function parseChatlog(raw) {
  return raw.split(/\r?\n/).filter((l) => l.trim()).map((l) => ({ id: nid(), block: 0, override: false, ...parseLine(l) }))
}

// Resolve character names for every line (emotes: match known speakers, else first two words)
export function withNames(lines) {
  const known = [...new Set(lines.filter((l) => l.type !== 'emote' && l.name).map((l) => l.name))].sort((a, b) => b.length - a.length)
  return lines.map((l) => {
    if (l.type !== 'emote') return l
    const body = l.text.replace(/^\*\s+/, '')
    // /do outcome: "* Is a middle aged man. (( Name ))" -> name from the trailing (( ))
    const dm = body.match(/\(\(\s*([^()]+?)\s*\)\)\s*\*?\s*$/)
    if (dm) return { ...l, name: dm[1].trim() }
    return { ...l, name: known.find((k) => body.startsWith(k)) || body.split(/\s+/).slice(0, 2).join(' ') }
  })
}
