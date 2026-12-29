// Italic is drawn as a slanted copy of the upright bold font (like the game), not the font's own milder italic
// The game outlines text with a hard 1px black ring on every side (a 3x3 dilation), not a round stroke: stamp the text
// at every offset of a square instead. Radius R is in picture pixels; big radii fall back to a round stroke (too many stamps).
const ringCache = new Map()
// Whole-pixel offsets that grow a letter by n pixels on every side (the game's 3x3 ring when n = 1). Up to 3 every offset of the
// square is used; above that only its edge (letters are thick enough by then that nothing is missed).
const ringOffsets = (n) => {
  let o = ringCache.get(n); if (o) return o
  o = []
  for (let x = -n; x <= n; x++) for (let y = -n; y <= n; y++) if (n <= 3 || Math.abs(x) === n || Math.abs(y) === n || (x === 0 && y === 0)) o.push([x, y])
  ringCache.set(n, o); return o
}
const SLANT = 0.3
const fontStr = (size) => `bold ${size}px Arial, Verdana, sans-serif`
const slanted = (c, wd, x, y, f) => { if (!wd.italic) { f(x, y); return } c.save(); c.translate(x, y); c.transform(1, 0, -SLANT, 1, 0, 0); f(0, 0); c.restore() }

const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// The game's chatlog drops the * characters, so when a line has none we GUESS where the emote/speech switches:
//  - speech line: a sentence that starts with the speaker's own name ("... shit. Ioannis heaves a sigh.") is the emote
//  - emote line: a trailing run of ALL CAPS words ("... takes out his gun FUCK YOU!") is the speech
// Returns the character index where the colour flips, or -1. Real stars in the line always win over guessing.
function guessSplit(line) {
  const s = line.text
  if (s.replace(/^\*\s/, '').includes('*')) return -1
  if (line.type === 'emote') {
    const words = [...s.matchAll(/\S+/g)]
    const isCaps = (w) => /[A-Z]/.test(w) && !/[a-z(){}[\]]/.test(w)
    let k = words.length
    while (k > 0 && isCaps(words[k - 1][0])) k--
    const run = words.length - k
    if (run === 0 || k < 4) return -1
    const last = words[words.length - 1][0]
    if (run === 1 && !(last.replace(/[^A-Za-z]/g, '').length >= 4 && /[!?]$/.test(last))) return -1
    return words[k].index
  }
  if (['say', 'low', 'lower', 'whisper', 'whispercar'].includes(line.type) && line.name) {
    const colon = s.indexOf(':')
    if (colon < 0) return -1
    const alts = [line.name, ...line.name.split(/\s+/).filter((p) => p.length > 2)]
    const re = new RegExp('[.!?…]["\')\\]]*\\s+(' + alts.map(esc).join('|') + ')\\b', 'g')
    re.lastIndex = colon + 1
    const m = re.exec(s)
    return m ? m.index + m[0].length - m[1].length : -1
  }
  return -1
}

const CODE_COLORS = { r: '#FF0000', g: '#32CD32', y: '#FFFF00', b: '#1E90FF', p: '#FFC0CB', q: '#FFC0CB', o: '#FFA500', c: '#999999', m: '#999999', w: '#FFFFFF' }

// Line -> styled segments: handles [!], {p}..{/p}, {s}..{/s}, {#hex}..{/} and *stars*.
// Stars work like in the game (starStyle 'emote'):
//   speech line:  Fuck this shit. *Ioannis sighs.*   -> the starred part turns into emote colour
//   emote line:   * Ioannis takes out his gun* FUCK YOU!  -> after the closing star it is speech (white)
// The star characters themselves are not drawn. With starStyle 'italic', *text* is italic instead.
export function tokenize(line, colors, starStyle = 'emote', guess = true) {
  const base = colors[line.type] || colors.other
  const isEmote = line.type === 'emote'
  const flip = isEmote ? colors.say : colors.emote
  const segs = []
  if (line.bang) segs.push({ text: '[!] ', color: colors.bang, italic: false, ri: -1 })
  const s = line.text
  const stack = [base]
  let italic = false, flipped = false, buf = '', blur = 0, ital = 0, bufStart = 0 // bufStart = where this piece starts in the raw line text
  let code = null // colour set by an in-game code like ~r~ or !{#RRGGBB} (null = the line's own colour)
  const cur = () => (stack.length > 1 ? stack[stack.length - 1] : code || (flipped ? flip : base))
  const flush = () => { if (buf) { segs.push({ text: buf, color: cur(), italic: italic || ital > 0, ti: ital > 0, blur: blur > 0, ri: bufStart }); buf = '' } }
  const flipAt = starStyle === 'emote' && guess ? guessSplit(line) : -1
  for (let i = 0; i < s.length;) {
    if (i === flipAt) { flush(); flipped = true }
    const rest = s.slice(i)
    let m
    // in-game colour codes: ~r~ ~g~ ~y~ ~b~ ~p~ ~o~ ~c~ ~w~ set a colour, ~s~ and !{} go back to the line's colour, ~n~ is a space
    if ((m = rest.match(/^~([rgybpqocmwsn])~/i))) {
      flush(); const k = m[1].toLowerCase()
      if (k === 'n') segs.push({ text: ' ', color: cur(), italic, blur: false, ri: -1 }); else code = k === 's' ? null : CODE_COLORS[k]
      i += m[0].length; continue
    }
    if (rest.startsWith('!{}')) { flush(); code = null; i += 3; continue }
    if ((m = rest.match(/^!\{(#[0-9a-fA-F]{6})\}/))) { flush(); code = m[1].toUpperCase(); i += m[0].length; continue }
    if (rest.startsWith('{i}')) { flush(); ital++; i += 3; continue }                  // {i}..{/i} = italic talk (separate from the *star* emote switch)
    if (rest.startsWith('{/i}')) { flush(); ital = Math.max(0, ital - 1); i += 4; continue }
    if (rest.startsWith('{b}')) { flush(); blur++; i += 3; continue }                 // {b}..{/b} = blurred (censored) text
    if (rest.startsWith('{/b}')) { flush(); blur = Math.max(0, blur - 1); i += 4; continue }
    if (rest.startsWith('{s}')) { flush(); stack.push(colors.say); i += 3; continue }
    if (rest.startsWith('{/s}')) { flush(); if (stack.length > 1) stack.pop(); i += 4; continue }
    if (rest.startsWith('{p}')) { flush(); stack.push(colors.emote); i += 3; continue }
    if (rest.startsWith('{/p}')) { flush(); if (stack.length > 1) stack.pop(); i += 4; continue }
    if ((m = rest.match(/^\{(#[0-9a-fA-F]{6})\}/))) { flush(); stack.push(m[1]); i += m[0].length; continue }
    if (rest.startsWith('{/}')) { flush(); if (stack.length > 1) stack.pop(); i += 3; continue }
    if (s[i] === '*') {
      if (i === 0 && s[1] === ' ') { if (!buf) bufStart = i; buf += '*'; i++; continue } // emote marker stays literal
      const left = i > 0 && s[i - 1] !== ' '                                   // star touches the word before it
      const right = i + 1 < s.length && s[i + 1] !== ' ' && s[i + 1] !== '*'   // star touches the word after it
      const later = s.indexOf('*', i + 1) > 0
      if (starStyle === 'italic') {
        if (italic) { flush(); italic = false; i++; continue }
        if (right && later) { flush(); italic = true; i++; continue }
      } else {
        if (italic && left) { flush(); italic = false; i++; continue }
        if (isEmote) {
          if (!flipped && left) { flush(); flipped = true; i++; continue }            // "gun* SPEECH"
          if (flipped && !left && right) { flush(); flipped = false; i++; continue }  // "SPEECH *emote again*"
          if (!flipped && right && later) { flush(); italic = true; i++; continue }   // *emphasis* inside an emote
        } else {
          if (!flipped && !left && right && later) { flush(); flipped = true; i++; continue } // "*emote*" inside speech
          if (flipped && left) { flush(); flipped = false; i++; continue }
        }
      }
    }
    if (!buf) bufStart = i
    buf += s[i]; i++
  }
  flush()
  return segs
}

export function wrapSegments(ctx, segs, maxW, size) {
  const words = []
  for (const sg of segs) {
    ctx.font = fontStr(size, sg.italic)
    let off = 0 // each word remembers where it starts in the raw line text (ri), so the picture can be clicked to colour exact words
    for (const p of sg.text.split(/(\s+)/)) { if (p !== '') words.push({ ...sg, text: p, w: ctx.measureText(p).width, ri: sg.ri >= 0 ? sg.ri + off : -1 }); off += p.length }
  }
  const rows = []
  let cur = [], w = 0
  const trim = () => { while (cur.length && /^\s+$/.test(cur[cur.length - 1].text)) { w -= cur[cur.length - 1].w; cur.pop() } }
  for (const wd of words) {
    const sp = /^\s+$/.test(wd.text)
    if (w + wd.w > maxW && cur.length && !sp) { trim(); rows.push({ words: cur, w }); cur = []; w = 0 }
    if (sp && !cur.length) continue
    cur.push(wd); w += wd.w
  }
  trim()
  if (cur.length) rows.push({ words: cur, w })
  return rows
}

// Browsers downscale big images in one harsh pass (blurry/aliased). Halve repeatedly until the source is
// less than 2x the target size, then the final draw is sharp. Cached per image + step count.
const stepCache = new WeakMap()
function stepDown(img, scale) {
  if (scale >= 0.5) return img
  const steps = Math.min(12, Math.floor(Math.log2(1 / scale))) // capped: a crafted tiny scale must not loop forever
  const hit = stepCache.get(img)
  if (hit && hit.steps === steps) return hit.src
  let src = img, w = img.width, h = img.height
  for (let i = 0; i < steps; i++) {
    w = Math.max(1, Math.round(w / 2)); h = Math.max(1, Math.round(h / 2))
    const c = document.createElement('canvas')
    c.width = w; c.height = h
    const x = c.getContext('2d')
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high'
    x.drawImage(src, 0, 0, w, h)
    src = c
  }
  stepCache.set(img, { steps, src })
  return src
}

// Blur must never fail open: if this browser ignores ctx.filter, censored words are drawn as a solid bar instead.
let canFilter = null
function canBlur() {
  if (canFilter === null) {
    try { const g = document.createElement('canvas').getContext('2d'); g.filter = 'blur(1px)'; canFilter = g.filter === 'blur(1px)' } catch { canFilter = false }
  }
  return canFilter
}
const BLUR_K = 0.38 // blur radius as a fraction of the font size: strong enough that digits and names can't be read
// One reusable outline layer (allocating a full-size canvas on every redraw was slow and memory hungry)
let layerCanvas2 = null
let layerCanvas = null

// st: { lines, blocks, hidden, icOnly, keepSpacing, colors, font, lineH, outW, outH, scale, designW, wrapW }
// Layout is computed in "native" chat units (12px font, wrap at designW - margins) and drawn scaled by st.scale,
// so the line breaks are identical whatever size the picture is.
export function layoutBlocks(ctx, st) {
  const s = st.scale
  return st.blocks.map((b) => {
    const font = b.font || st.font
    const lineH = st.keepSpacing ? font * 1.25 : (b.lineH || st.lineH)
    const maxW = b.wrapW || st.wrapW || Math.max(40, st.designW - b.x - 10) // auto: wraps only where the text would leave the picture (10px margin on the right)
    const rows = []
    for (const l of st.lines) {
      if (l.block !== b.id) continue
      if (l.name && st.hidden.has(l.name)) continue
      if (st.icOnly && l.type === 'other') continue
      rows.push(...wrapSegments(ctx, tokenize(l, st.colors, st.starStyle, st.guessMix), maxW, font).map((r) => ({ ...r, lid: l.id })))
    }
    const w = Math.max(0, ...rows.map((x) => x.w)), h = rows.length * lineH
    const ty = b.bottom ? st.outH / s - h - b.y : b.y
    return { b, rows, w, h, font, lineH, ty, s, sx: b.x * s, sy: ty * s, sw: w * s, sh: h * s }
  })
}

export function draw(ctx, st, layout, chatOnly = false) { // chatOnly: no picture, no backdrop: just the chat on transparent
  const { outW, outH, img, view, outline, shadow } = st
  const s = st.scale
  ctx.save()
  if (!chatOnly) { ctx.fillStyle = '#222'; ctx.fillRect(0, 0, outW, outH) }
  if (img && !chatOnly) {
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    const src = stepDown(img, view.scale)
    ctx.drawImage(src, view.x, view.y, img.width * view.scale, img.height * view.scale)
  }
  // gradients under text (picture pixels)
  for (const { b, rows, sy, sh } of layout) {
    if (chatOnly || !b.gradient || !rows.length) continue
    const y0 = sy - 6 * s, y1 = sy + sh + 6 * s
    const top = sy + sh / 2 < outH / 2
    const g = ctx.createLinearGradient(0, y0, 0, y1)
    g.addColorStop(0, `rgba(0,0,0,${top ? b.opacity : 0})`)
    g.addColorStop(1, `rgba(0,0,0,${top ? 0 : b.opacity})`)
    ctx.fillStyle = g
    ctx.fillRect(0, y0, outW, y1 - y0)
  }
  // optional solid black bar behind a block (hides the picture under the chat)
  // one black box per line, ending where that line's text ends (like the in-game chat)
  // Rounding 0: one box per line. Rounding above 0: one rounded box around the whole block.
  for (const { b, rows, w, sx, sy, sw, sh, lineH, font: bf } of layout) {
    if (!b.solid || !rows.length) continue
    ctx.fillStyle = `rgba(0,0,0,${b.solidA ?? 1})`
    // the outline and glyph edges stick out past the measured text, so 0 padding still covers all the ink
    const ink = (outline / 1.5 * bf / 12 + 1) * s
    const pad = (b.solidPad ?? 3) * s + ink, rad = Math.min((b.solidR ?? 0) * s, (sh + 2 * pad) / 2, (sw + 2 * pad) / 2)
    if (rad > 0 || b.solidJoin) {
      ctx.beginPath()
      if (rad > 0 && ctx.roundRect) ctx.roundRect(sx - pad, sy - pad, sw + 2 * pad, sh + 2 * pad, rad)
      else ctx.rect(sx - pad, sy - pad, sw + 2 * pad, sh + 2 * pad)
      ctx.fill()
      continue
    }
    const lh = lineH * s
    // all lines go into ONE path (filled once), and each overlaps the next a little, so zoomed previews never show a seam
    ctx.beginPath()
    rows.forEach((row, i) => {
      const y0 = sy + i * lh - (i === 0 ? pad : 0), y1 = sy + (i + 1) * lh + (i === rows.length - 1 ? pad : 0.75 * s)
      ctx.rect(sx - pad, y0, row.w * s + 2 * pad, y1 - y0)
    })
    ctx.fill()
  }
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'
  ctx.miterLimit = 2
  ctx.lineWidth = outline
  const k = ctx.getTransform().a // preview zoom factor already on the context; shadows ignore transforms, so scale them by hand
  ctx.scale(s, s)
  // Pass 1: all outlines go onto ONE flat black layer, which is then drawn once with the soft shadow.
  // (Shadowing each word separately made neighbouring shadows overlap and darken into black patches.)
  // Pass 2: every coloured fill on top, so outlines never cover letters of the row above.
  const fb = canBlur()
  const eachWord = (fn) => {
    for (const { b, rows, font, lineH, ty } of layout) {
      rows.forEach((row, i) => {
        const y = ty + i * lineH + font
        let x = b.x
        // text starts on a whole device pixel (like the game), so the letters and their ring are equally crisp
        for (const wd of row.words) { fn(wd, Math.round(x * s * k) / (s * k), Math.round(y * s * k) / (s * k), font); x += wd.w }
      })
    }
  }
  if (outline > 0) {
    const M = ctx.getTransform()
    const lay = layerCanvas || (layerCanvas = document.createElement('canvas'))
    if (lay.width !== ctx.canvas.width) lay.width = ctx.canvas.width
    if (lay.height !== ctx.canvas.height) lay.height = ctx.canvas.height
    const l = lay.getContext('2d')
    l.setTransform(1, 0, 0, 1, 0, 0); l.clearRect(0, 0, lay.width, lay.height)
    l.setTransform(M)
    l.textBaseline = 'alphabetic'; l.lineJoin = 'round'; l.miterLimit = 2; l.strokeStyle = '#000'
    eachWord((wd, x, y, font) => {
      l.font = fontStr(font, wd.italic)
      l.lineWidth = outline * font / 12 // outline grows with the text size, so big text doesn't get a thin outline
      if (wd.blur && !fb) return // no blur support: the fill pass draws a solid bar for this word
      l.filter = wd.blur ? `blur(${BLUR_K * font * s * k}px)` : 'none'
      const pxU = 1 / (s * k) // one device pixel in text units
      const Rdev = outline / 1.5 * font / 12 / pxU // ring width in device pixels: outline 1.5 at the default size = the game's 1px ring
      l.fillStyle = '#000'
      if (wd.blur) { slanted(l, wd, x, y, (px, py) => { l.lineWidth = 2 * Rdev * pxU; l.strokeText(wd.text, px, py) }); return } // blurred words: one soft stroke, the ring shape doesn't matter
      const n = Math.floor(Rdev + 1e-6) // whole pixels are stamped hard; the leftover fraction is added below, so the slider is smooth
      if (n <= 12) { for (const [dx, dy] of ringOffsets(n)) slanted(l, wd, x + dx * pxU, y + dy * pxU, (px, py) => l.fillText(wd.text, px, py)) }
      else slanted(l, wd, x, y, (px, py) => { l.lineWidth = 2 * Rdev * pxU; l.strokeText(wd.text, px, py) })
    })
    l.filter = 'none'
    // fraction of a pixel left over (R is not a whole number): grow the ring by one more pixel at partial strength
    const R0 = layout.length ? outline / 1.5 * layout[0].font / 12 * s * k : 0, frac = R0 - Math.floor(R0 + 1e-6)
    if (frac > 0.03) {
      const t2 = layerCanvas2 || (layerCanvas2 = document.createElement('canvas'))
      if (t2.width !== lay.width) t2.width = lay.width
      if (t2.height !== lay.height) t2.height = lay.height
      const tc = t2.getContext('2d'); tc.setTransform(1, 0, 0, 1, 0, 0); tc.clearRect(0, 0, t2.width, t2.height); tc.drawImage(lay, 0, 0)
      l.setTransform(1, 0, 0, 1, 0, 0); l.globalAlpha = 1 - Math.pow(1 - frac, 1 / 3) // up to 3 shifted copies meet on an edge
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) l.drawImage(t2, dx, dy)
      l.globalAlpha = 1; l.setTransform(M)
    }
    // Defringe: cut the letters (grown by `defringe` px) out of the outline layer, so no black sits under the smoothed
    // edge pixels and the outline starts a hair away from the letter. This also opens up small holes (C, A, 8, @) and thin marks (-).
    const df = st.defringe || 0
    if (df > 0) {
      l.globalCompositeOperation = 'destination-out'
      l.fillStyle = '#000'; l.strokeStyle = '#000'
      eachWord((wd, x, y, font) => {
        if (wd.blur) return
        l.font = fontStr(font, wd.italic)
        l.lineWidth = df * font / 12
        slanted(l, wd, x, y, (px, py) => { l.fillText(wd.text, px, py); l.strokeText(wd.text, px, py) })
      })
      l.globalCompositeOperation = 'source-over'
    }
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    if (shadow) { ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowOffsetX = s * k; ctx.shadowOffsetY = s * k; ctx.shadowBlur = (st.shadowBlur ?? 2) * s * k }
    ctx.drawImage(lay, 0, 0)
    ctx.restore()
  }
  eachWord((wd, x, y, font) => {
    ctx.font = fontStr(font, wd.italic); ctx.fillStyle = wd.color
    if (wd.blur && !fb) { // fail closed: opaque bar, the text itself is not drawn at all
      ctx.fillStyle = '#000'
      ctx.fillRect(x, y - font * 0.85, ctx.measureText(wd.text.trimEnd()).width, font * 1.05)
      return
    }
    ctx.filter = wd.blur ? `blur(${BLUR_K * font * s * k}px)` : 'none'
    slanted(ctx, wd, x, y, (px, py) => ctx.fillText(wd.text, px, py))
  })
  ctx.filter = 'none'
  ctx.restore()
}
