// Colours follow the in-game values (checked against chatlogmagic.gta.world's own list)
export const DEFAULT_COLORS = {
  say: '#FFFFFF', low: '#A6ACAF', lower: '#999999', emote: '#C2A2DA', bang: '#EB00B4', money: '#32CD32', phone: '#FFFF00', call: '#FFFFFF', whisper: '#EDA841', whispercar: '#FFFF00', radio: '#1E90FF',
  good: '#32CD32', bad: '#FF0000', warn: '#FFFF00', orange: '#FFA500', ads: '#2ECC71', mic: '#E7CE02',
  other: '#FFFFFF',
}
// Earlier versions' defaults: a stored colour that still equals one of these is moved to the new default
export const OLD_DEFAULTS = { low: '#E6E6E6', lower: '#BEBEBE', money: '#88D67F', bang: '#FF69B4' }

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
const RADIO = /^(?:\*\*\[S:\s*.*CH:\s*.*\]|\[(?:Faction|Dep|Department|HQ|Dispatch|Radio|R|911|XM Radio)\]|\[[^\]]*\bIntercom\b[^\]]*\]:)/i
// Other game lines that have their own colour in-game (whole line in one colour)
const MIC = /^[\p{L}0-9_]+(?:\s[\p{L}0-9_]+)*\s+\[Microphone\]:/iu
const ADS = /^\[[^\]]*\b(?:Advertisement|News|Ad)\b[^\]]*\]/i
const ORANGE = /^(?:\[Transaction\]|\[Cashbox\]|You (?:took|placed)\s)/i
const BAD = /^(?:Admin\s+.*\s+(?:banned|jailed|muted|kicked|warned|prisoned|punished)|Server:\s+.*\s+(?:banned|jailed|muted|kicked|warned)|\[ADMIN\]|\[ERROR\]|You do not have\s|Your vehicle insurance has expired|You(?:'ve)? locked\b)/i
const WARN = /^(?:\[WARNING\]|Your vehicle insurance expires in|Use F3 to activate|We've placed a blip|A blip has been|A waypoint has been|GPS set to|GPS location|A checkpoint has been)/i
const GOOD = /^(?:You (?:gave|received)\s+.+\s+(?:to|from)\s+.+|.+\spaid you\s+\$[\d,]+|You've used\s|You have successfully\s|Successfully\s|Your vehicle has been teleported|Vehicle parked\.|Waypoint set on GPS by\s|Refilling\s+[\d.]+\s+gallons|You(?:'ve)? unlocked\b)/i

let counter = 1
export const nid = () => counter++
export const bumpIds = (n) => { counter = Math.max(counter, n + 1) }

// Detect type and speaker from a line's text (no timestamp / [!] prefix)
export function detect(text) {
  // Long whitespace runs / very long lines made some patterns crawl: match on a collapsed, capped copy
  text = text.replace(/\s{2,}/g, ' ').slice(0, 1500)
  if (/^\*\s/.test(text)) return { type: 'emote', name: null }
  const ph = text.match(PHONE)
  if (ph) return { type: 'phone', name: ph[1].trim() }
  if (CALL.test(text)) return { type: 'call', name: null }
  if (MONEY.test(text)) return { type: 'money', name: null }
  if (RADIO.test(text)) return { type: 'radio', name: null }
  if (MIC.test(text)) return { type: 'mic', name: null }
  if (ADS.test(text)) return { type: 'ads', name: null }
  if (ORANGE.test(text)) return { type: 'orange', name: null }
  if (BAD.test(text)) return { type: 'bad', name: null }
  if (WARN.test(text)) return { type: 'warn', name: null }
  if (GOOD.test(text)) return { type: 'good', name: null }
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
