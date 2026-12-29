import React, { useEffect, useRef, useState, useMemo } from 'react'
import { parseChatlog, detect, withNames, DEFAULT_COLORS, OLD_DEFAULTS, nid, bumpIds } from './parser.js'
import { draw, layoutBlocks } from './render.js'

const SAMPLE = `[15:04:20] Spiros Xaralampidis says: Had something to take care of, y'know. My bad for being late.
[15:04:22] Xavier Gardet says: We chillin', no complaints. *Congratulations on yo' promotion.*
[15:04:25] Spiros Xaralampidis says [low] (to Xavier Gardet): Say, though -- down to talk a bit after the shift?
[15:04:29] [!] Xavier Gardet says [low] (to Spiros Xaralampidis): Yawp, hope this time it ain't no emergencies.
[15:04:31] * Xavier Gardet leans against the Primo. What you tryina' talmbout then, my boy?
[15:04:35] Spiros Xaralampidis says [lower] (to Xavier Gardet): Thought about asking you something. {p}He then pats Xavier's back.{/p}
[15:04:40] You have been paid $1,250.
[15:04:41] [INFO] Your player ID is 193.
[15:04:44] Ariadne Xaralampidis says [lower]: *It is done.*`

const COLOR_LABELS = { say: 'Says', low: 'Says [low]', lower: 'Says [lower]', emote: 'Emote / do', money: 'Payments', phone: 'Phone (other end)', whisper: 'Whisper', whispercar: 'Whisper (car)', radio: 'Radio / intercom', call: 'Call messages', good: 'Success lines', bad: 'Errors and admin', warn: 'Warnings and GPS', orange: 'Transactions', ads: 'Ads and news', mic: 'Microphone', bang: '[!] tag', other: 'Other' }
const TYPES = ['say', 'low', 'lower', 'emote', 'money', 'phone', 'call', 'whisper', 'whispercar', 'radio', 'good', 'bad', 'warn', 'orange', 'ads', 'mic', 'other']
const TABS = [['image', 'Image'], ['chat', 'Chatlog'], ['blocks', 'Blocks'], ['style', 'Style']]
const KEY = 'rp-chatlog-editor-v1'
const mctx = document.createElement('canvas').getContext('2d')

// Editable text of one block (one line per row, "[!] " prefix for [!] lines)
function BlockText({ block, lines, onCommit }) {
  const text = lines.map((l) => (l.bang ? '[!] ' : '') + l.text).join('\n')
  const [val, setVal] = useState(text)
  const ref = useRef(null)
  useEffect(() => { if (document.activeElement !== ref.current) setVal(text) }, [text])
  return (
    <textarea ref={ref} className="bt" rows={Math.min(8, Math.max(3, lines.length + 1))} value={val} spellCheck={false}
      placeholder="This block has no lines yet."
      onChange={(e) => { setVal(e.target.value); onCommit(block.id, e.target.value) }} />
  )
}

const loadSettings = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {} } catch { return {} } }
const DESIGN_W = 460 // the chat is laid out as in a 460px-wide screenshot, then scaled to the picture
const clampN = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d) // keeps imported/stored numbers sane
// One-click looks (pick 7) and the user's own saved looks (pick 6, kept in this browser only)
const PRESET_LOOKS = [
  { name: 'In-game', s: { font: 12, outline: 1.5, shadowBlur: 0, shadow: true, keepSpacing: true, autoFit: true } },
  { name: 'Thin outline', s: { outline: 1, shadowBlur: 0, shadow: true } },
  { name: 'Heavy outline', s: { outline: 2.5, shadowBlur: 2, shadow: true } },
  { name: 'Large text', s: { font: 15, outline: 1.5, shadowBlur: 0, keepSpacing: true } },
]
const LOOKS_KEY = 'rp-chatlog-looks-v1'
const HEX = /^#[0-9a-fA-F]{6}$/
const cleanLook = (s) => {
  const o = {}
  if (!s || typeof s !== 'object') return o
  if (typeof s.font === 'number') o.font = clampN(s.font, 6, 60, 12)
  if (typeof s.outline === 'number') o.outline = clampN(s.outline, 0, 5, 1.5)
  if (typeof s.shadowBlur === 'number') o.shadowBlur = clampN(s.shadowBlur, 0, 5, 0)
  if (typeof s.defringe === 'number') o.defringe = clampN(s.defringe, 0, 2, 0)
  if (typeof s.wrapW === 'number') o.wrapW = clampN(s.wrapW, 0, 6000, 0)
  for (const k of ['shadow', 'keepSpacing', 'autoFit', 'guessMix']) if (typeof s[k] === 'boolean') o[k] = s[k]
  if (s.starStyle === 'emote' || s.starStyle === 'italic') o.starStyle = s.starStyle
  if (s.colors && typeof s.colors === 'object') { o.colors = {}; for (const k of Object.keys(DEFAULT_COLORS)) if (HEX.test(s.colors[k])) o.colors[k] = s.colors[k] }
  return o
}
// a colour saved in this browser that still equals an old default becomes the new default (colours you changed yourself stay)
const freshColors = (c) => { const o = {}; for (const k of Object.keys(DEFAULT_COLORS)) if (c && typeof c[k] === 'string' && HEX.test(c[k])) o[k] = c[k]; for (const k of Object.keys(OLD_DEFAULTS)) if (typeof o[k] === 'string' && o[k].toUpperCase() === OLD_DEFAULTS[k]) delete o[k]; return o }
const loadLooks = () => {
  try { const a = JSON.parse(localStorage.getItem(LOOKS_KEY)); return Array.isArray(a) ? a.filter((l) => l && typeof l.name === 'string').slice(0, 12).map((l) => ({ name: l.name.slice(0, 30), s: cleanLook(l.s) })) : [] } catch { return [] }
}
const newBlock = (id, y, bottom = false) => ({ id, x: 10, y, bottom, gradient: true, opacity: 0.5 })

export default function App() {
  const saved = useMemo(loadSettings, [])
  const canvasRef = useRef(null)
  const [tab, setTab] = useState('image')
  const [zoom, setZoom] = useState(saved.zoom || 1)
  const [fitMode, setFitMode] = useState(saved.fitMode ?? true) // preview zoom: fit the window, or a fixed percentage
  const [avail, setAvail] = useState({ w: 800, h: 600 })
  const wrapRef = useRef(null)
  const stageRef = useRef(null)
  const [img, setImg] = useState(null)
  const [imgSrc, setImgSrc] = useState(null)
  const [outW, setOutW] = useState(saved.outW || 460)
  const [outH, setOutH] = useState(saved.outH || 300)
  const [preset, setPreset] = useState(saved.preset ?? '460') // '460' (height follows the image), '800', '600', or null (custom)
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 })
  const [raw, setRaw] = useState('')
  const [lines, setLines] = useState([])
  const [blocks, setBlocks] = useState([newBlock(0, 5)])
  const [sel, setSel] = useState(0)
  const [hiddenArr, setHiddenArr] = useState([])
  const [colors, setColors] = useState({ ...DEFAULT_COLORS, ...freshColors(saved.colors) })
  const [font, setFont] = useState(clampN(saved.font, 6, 60, 12))
  const [lineH, setLineH] = useState(clampN(saved.lineH, 6, 80, 15))
  const [sizes, setSizes] = useState(saved.sizes || {}) // chat size multiplier remembered per size preset
  const [guessMix, setGuessMix] = useState(saved.guessMix ?? true)
  const [starStyle, setStarStyle] = useState(saved.starStyle || 'emote')
  const [autoFit, setAutoFit] = useState(saved.autoFit ?? true)
  const [keepSpacing, setKeepSpacing] = useState(saved.keepSpacing ?? true)
  const [outline, setOutline] = useState(saved.ov === 4 ? clampN(saved.outline, 0, 5, 1.5) : 1.5) // ov = settings version; older saves had a thick outline that clogged letter holes
  const [shadow, setShadow] = useState(saved.shadow ?? true)
  const [defringe, setDefringe] = useState(saved.ov === 4 ? clampN(saved.defringe, 0, 2, 0) : 0)
  const [shadowBlur, setShadowBlur] = useState(saved.ov === 4 ? clampN(saved.shadowBlur, 0, 5, 0) : 0)
  const [icOnly, setIcOnly] = useState(saved.icOnly ?? true)
  const [wrapW, setWrapW] = useState(clampN(saved.wrapW, 0, 6000, 0))
  const [wrapColor, setWrapColor] = useState('#FFD700')
  const [over, setOver] = useState(false)
  const [drag, setDrag] = useState(false)
  const [status, setStatus] = useState('')
  const [chatView, setChatView] = useState('paste') // Chatlog tab: 'paste' or 'lines'
  const [openLine, setOpenLine] = useState(null)
  const [looks, setLooks] = useState(loadLooks)
  const [lookName, setLookName] = useState('')
  const [showKeys, setShowKeys] = useState(false)
  const [, setHv] = useState(0) // bumps when undo history changes, so the buttons re-render

  const named = useMemo(() => withNames(lines), [lines])
  const names = useMemo(() => [...new Set(named.filter((l) => l.name).map((l) => l.name))], [named])
  const hidden = useMemo(() => new Set(hiddenArr), [hiddenArr])
  const filtered = named.filter((l) => l.type === 'other').length
  const sizeKey = preset ?? 'custom'
  const chatSize = sizes[sizeKey] ?? 1
  const scale = (autoFit ? outW / DESIGN_W : 1) * chatSize
  const designW = autoFit ? DESIGN_W : outW
  const st = { outW, outH, img, view, lines: named, blocks, hidden, icOnly, keepSpacing, starStyle, guessMix, colors, font, lineH, outline, shadow, shadowBlur, defringe, wrapW, scale, designW }
  const layout = layoutBlocks(mctx, st)
  const layoutRef = useRef(layout); layoutRef.current = layout
  const viewRef = useRef(view); viewRef.current = view

  // Preview canvas is drawn at on-screen pixel density (zoom x device ratio) so it isn't upscaled/blurry;
  // export draws a separate canvas at exactly outW x outH.
  const Z = fitMode ? Math.min(4, Math.max(0.1, Math.min((avail.w - 48) / outW, (avail.h - 24) / outH))) : zoom
  const pk = Math.min(Math.max(Z * (window.devicePixelRatio || 1), 1), 4)
  useEffect(() => {
    const c = canvasRef.current
    const w = Math.round(outW * pk), h = Math.round(outH * pk)
    if (c.width !== w) c.width = w
    if (c.height !== h) c.height = h
    const g = c.getContext('2d')
    g.setTransform(w / outW, 0, 0, h / outH, 0, 0)
    draw(g, st, layout)
  })
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ ov: 4, colors, font, lineH, outline, shadow, shadowBlur, defringe, outW, wrapW, icOnly, zoom, keepSpacing, autoFit, outH, preset, sizes, fitMode, starStyle, guessMix })) } catch { /* ignore */ }
  }, [colors, font, lineH, outline, shadow, shadowBlur, defringe, outW, wrapW, icOnly, zoom, keepSpacing, autoFit, outH, preset, sizes, fitMode, starStyle, guessMix])
  useEffect(() => {
    if (!status) return
    const t = setTimeout(() => setStatus(''), 3000)
    return () => clearTimeout(t)
  }, [status])

  const fit = (im, w, h) => {
    const s = Math.max(w / im.width, h / im.height)
    setView({ scale: s, x: (w - im.width * s) / 2, y: (h - im.height * s) / 2 })
  }
  const setImage = (src, then) => {
    const im = new Image()
    im.onload = () => { setImg(im); setImgSrc(src); then(im) }
    im.src = src
  }
  const loadFile = (file) => {
    if (!file || !file.type.startsWith('image/')) return
    const r = new FileReader()
    r.onload = () => setImage(r.result, (im) => {
      // fixed presets keep their frame (800x600 / 600x720); otherwise the height follows the image
      const h = (preset === '800' || preset === '600' || preset === '500') ? outH : Math.round(outW * im.height / im.width)
      setOutH(h); fit(im, outW, h); setTab('chat')
    })
    r.readAsDataURL(file)
  }
  const setSize = (w, h, p = null) => { setOutW(w); setOutH(h); setPreset(p); if (img) fit(img, w, h) }

  // canvas pixel position of a pointer event (accounts for preview zoom)
  const pos = (e) => {
    const r = canvasRef.current.getBoundingClientRect()
    return [(e.clientX - r.left) * outW / r.width, (e.clientY - r.top) * outH / r.height]
  }
  const posRef = useRef(pos); posRef.current = pos

  // measure the preview area (for Fit) and let Ctrl+scroll zoom the whole preview
  useEffect(() => {
    const w = wrapRef.current, stage = stageRef.current
    const ro = new ResizeObserver(() => setAvail({ w: w.clientWidth, h: w.clientHeight }))
    ro.observe(w)
    // scrolling over the dark area around the screenshot (or Ctrl + scroll anywhere) zooms the whole preview, like Photoshop
    const onStageWheel = (e) => {
      const onPicture = e.target.closest && e.target.closest('canvas, .selbox, .empty')
      if (e.ctrlKey || e.metaKey || !onPicture) { e.preventDefault(); zoomByRef.current(Math.exp(-e.deltaY * 0.002)) }
    }
    stage.addEventListener('wheel', onStageWheel, { passive: false })
    return () => { ro.disconnect(); stage.removeEventListener('wheel', onStageWheel) }
  }, [])

  // wheel zoom
  useEffect(() => {
    const c = canvasRef.current
    const onWheel = (e) => {
      if (e.ctrlKey || e.metaKey) return // Ctrl+scroll zooms the whole preview instead (handled on the stage)
      e.preventDefault()
      const [mx, my] = posRef.current(e)
      const v = viewRef.current
      const ns = Math.min(Math.max(v.scale * Math.exp(-e.deltaY * 0.0015), 0.05), 20)
      const k = ns / v.scale
      setView({ scale: ns, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k })
    }
    c.addEventListener('wheel', onWheel, { passive: false })
    return () => c.removeEventListener('wheel', onWheel)
  }, [])

  // pointer: drag a text block if hit, otherwise pan the image
  const dragRef = useRef(null)
  // "Colour words" mode: find the word under the pointer (nearest word when dragging past the ends)
  const wordAt = (mx, my, lid) => {
    for (const L of [...layoutRef.current].reverse()) {
      if (!L.rows.length) continue
      const ny = my / L.s - L.ty
      const ri = Math.floor(ny / L.lineH)
      const inside = ny >= 0 && ri < L.rows.length
      const rowIdx = lid != null ? L.rows.findIndex((r) => r.lid === lid) >= 0 ? Math.min(Math.max(ri, 0), L.rows.length - 1) : -1 : inside ? ri : -1
      if (rowIdx < 0) continue
      const row = L.rows[rowIdx]
      if (lid != null && row.lid !== lid) continue // a selection stays inside one line
      const nx = mx / L.s - L.b.x
      if (lid == null && (nx < -3 || nx > row.w + 3)) continue
      let x = 0, pick = null
      const real = row.words.filter((w) => w.ri >= 0 && !/^\s+$/.test(w.text))
      if (!real.length) continue
      for (const w of row.words) { if (w.ri >= 0 && !/^\s+$/.test(w.text) && nx >= x) pick = w; x += w.w }
      if (!pick) pick = real[0]
      return { lid: row.lid, a: pick.ri, b: pick.ri + pick.text.length, t: lineTextRef.current[row.lid] }
    }
    return null
  }
  const onDown = (e) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const [mx, my] = pos(e)
    if (wordMode) {
      const w = wordAt(mx, my, null)
      setWsel(w)
      dragRef.current = w ? { kind: 'words', lid: w.lid, a0: w.a, b0: w.b, t: w.t } : null
      return
    }
    const hit = [...layoutRef.current].reverse().find((l) => l.rows.length && mx >= l.sx && mx <= l.sx + l.sw && my >= l.sy && my <= l.sy + l.sh)
    if (hit) {
      const lid = hit.rows[Math.floor((my / hit.s - hit.ty) / hit.lineH)]?.lid // clicking text opens its line in the Lines list
      if (lid != null) { setOpenLine(lid); if (tabRef.current === 'chat') setChatView('lines') }
    }
    // a plain click on a word (no drag) selects it for colouring; Shift+click extends the selection along the same line
    let word = hit ? wordAt(mx, my, null) : null
    if (word && e.shiftKey && wsel && wsel.lid === word.lid) word = { lid: word.lid, a: Math.min(wsel.a, word.a), b: Math.max(wsel.b, word.b), t: wsel.t }
    if (hit) { setSel(hit.b.id); dragRef.current = { kind: 'block', id: hit.b.id, mx, my, bx: hit.b.x, ty: hit.ty, s: hit.s, word, moved: false } }
    else { setSel(null); setWsel(null); dragRef.current = { kind: 'pan', mx, my, v: viewRef.current } } // clicking away deselects
    setDrag(true)
  }
  const onMove = (e) => {
    const d = dragRef.current; if (!d) return
    const [mx, my] = pos(e)
    if (d.kind === 'words') {
      const w = wordAt(mx, my, d.lid)
      if (w) setWsel({ lid: d.lid, a: Math.min(d.a0, w.a), b: Math.max(d.b0, w.b), t: d.t })
      return
    }
    if (d.kind === 'resize') {
      const dx = (mx - d.mx) / d.s, dy = (my - d.my) / d.s, k = d.handle
      const E = k.includes('e'), W = k.includes('w'), N = k.includes('n'), S = k.includes('s')
      const clampW = (v) => Math.min(3000, Math.max(40, Math.round(v)))
      const clampL = (v) => Math.min(80, Math.max(6, Math.round(v)))
      if (k.length === 2) {
        // corner: scale the whole block, the opposite corner stays put
        const fx = (d.w0 + (E ? dx : -dx)) / d.w0, fy = (d.h0 + (S ? dy : -dy)) / d.h0
        const f = Math.max(0.3, Math.abs(fx - 1) >= Math.abs(fy - 1) ? fx : fy)
        const p = { font: Math.max(6, Math.round(d.font * f * 2) / 2), wrapW: clampW(d.ww * f) }
        if (!keepSpacing) p.lineH = clampL(d.lineH * f)
        if (W) p.x = Math.round(d.bx + d.w0 - d.w0 * f)
        if (N) p.y = Math.round(d.ty + d.h0 - d.h0 * f)
        patchBlock(d.id, { y: d.ty, bottom: false, ...p })
      } else if (E) patchBlock(d.id, { wrapW: clampW(d.ww + dx) })
      else if (W) { const nw = clampW(d.ww - dx); patchBlock(d.id, { wrapW: nw, x: Math.round(d.bx + d.ww - nw) }) }
      else if (keepSpacing) {
        // native spacing is locked, so top/bottom edges scale the whole block (text, spacing and width together)
        const f = Math.max(0.3, (d.h0 + (S ? dy : -dy)) / d.h0)
        const p = { font: Math.max(6, Math.round(d.font * f * 2) / 2), wrapW: clampW(d.ww * f) }
        if (N) p.y = Math.round(d.ty + d.h0 - d.h0 * f)
        patchBlock(d.id, { y: d.ty, bottom: false, ...p })
      }
      else if (S) patchBlock(d.id, { y: d.ty, bottom: false, lineH: clampL(d.lineH + dy / d.n) })
      else if (N) { const nl = clampL(d.lineH - dy / d.n); patchBlock(d.id, { lineH: nl, bottom: false, y: Math.round(d.ty + d.h0 - nl * d.n) }) }
    }
    else if (d.kind === 'pan') setView({ ...d.v, x: d.v.x + mx - d.mx, y: d.v.y + my - d.my })
    else {
      if (!d.moved) { // a tiny wobble is still a click on a word; only a real drag moves the block
        if (Math.abs(mx - d.mx) + Math.abs(my - d.my) <= 4) return
        d.moved = true; setWsel(null)
      }
      setBlocks((bs) => bs.map((b) => b.id === d.id ? { ...b, bottom: false, x: Math.round(d.bx + (mx - d.mx) / d.s), y: Math.round(d.ty + (my - d.my) / d.s) } : b))
    }
  }
  const onUp = () => {
    const d = dragRef.current
    if (d && d.kind === 'block' && !d.moved && d.word) setWsel(d.word) // click without dragging = select that word
    dragRef.current = null; setDrag(false)
  }
  // resize handles on the selected block: right edge = wrap width, corner = scale the whole block
  const HANDLES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
  const startResize = (handle) => (e) => {
    e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
    const l = layoutRef.current.find((x) => x.b.id === sel); if (!l) return
    const [mx, my] = pos(e)
    dragRef.current = { kind: 'resize', handle, id: sel, mx, my, bx: l.b.x, ty: l.ty, s: l.s, ww: Math.ceil(l.w) + 1, // start from the visible width so the edge follows the cursor
      w0: Math.max(20, l.w), h0: Math.max(10, l.h), n: Math.max(1, l.rows.length), font: l.font, lineH: l.lineH }
    setDrag(true)
  }

  // blocks
  const patchBlock = (id, p) => setBlocks((bs) => bs.map((b) => b.id === id ? { ...b, ...p } : b))
  // a new block starts with the same size settings as box 1 (width, font, line height, margin, gradient)
  const likeFirst = (bs, id) => {
    const f = bs[0] || {}, n = newBlock(id, 6, true)
    for (const k of ['x', 'wrapW', 'font', 'lineH', 'gradient', 'opacity', 'solid', 'solidA', 'solidPad', 'solidR', 'solidJoin']) if (f[k] !== undefined) n[k] = f[k]
    return n
  }
  const addBlock = () => { const id = nid(); setBlocks((bs) => [...bs, likeFirst(bs, id)]); setSel(id) }
  const removeBlock = (id) => {
    if (blocks.length < 2) return
    const rest = blocks.filter((b) => b.id !== id)
    setBlocks(rest); setLines((ls) => ls.map((l) => l.block === id ? { ...l, block: rest[0].id } : l)); setSel(rest[0].id)
  }
  const snap = (id, where) => {
    const l = layout.find((x) => x.b.id === id); if (!l) return
    patchBlock(id, where === 'bottom' ? { y: 6, bottom: true } : { y: 5, bottom: false })
  }
  const splitBefore = (idx) => {
    const cur = lines[idx].block, id = nid()
    setBlocks((bs) => [...bs, likeFirst(bs, id)])
    setLines((ls) => ls.map((l, i) => i >= idx && l.block === cur ? { ...l, block: id } : l)); setSel(id)
  }

  // lines
  const pasteLog = (text) => { setRaw(text); setLines(parseChatlog(text).map((l) => ({ ...l, block: blocks[0].id }))) }
  const setBlockText = (bid, text) => setLines((ls) => {
    const old = ls.filter((l) => l.block === bid)
    const fresh = parseChatlog(text).map((l, j) => (old[j] && old[j].text === l.text && old[j].bang === l.bang) ? old[j] : { ...l, block: bid })
    const first = ls.findIndex((l) => l.block === bid)
    const rest = ls.filter((l) => l.block !== bid)
    const at = first < 0 ? rest.length : ls.slice(0, first).filter((l) => l.block !== bid).length
    return [...rest.slice(0, at), ...fresh, ...rest.slice(at)]
  })
  const patchLine = (id, p) => setLines((ls) => ls.map((l) => l.id === id ? { ...l, ...p } : l))
  const editText = (l, text) => {
    if (/[\r\n]/.test(text)) { // Enter inside a line's box: the rest of the text becomes new lines right after it (same block and type)
      const parts = text.split(/\r?\n/).slice(0, 50), made = parts.slice(1).map((t) => ({ id: nid(), block: l.block, override: true, bang: false, type: l.type, name: l.name, text: t.trim() }))
      const first = parts[0]
      setLines((ls) => ls.flatMap((x) => x.id === l.id ? [{ ...x, ...(x.override ? { text: first } : { text: first, ...detect(first) }) }, ...made] : [x]))
      if (made.length) setOpenLine(made[made.length - 1].id)
      return
    }
    patchLine(l.id, l.override ? { text } : { text, ...detect(text) })
  }
  const move = (i, d) => setLines((ls) => { const a = [...ls]; let j = i + d; while (icOnly && a[j] && named[j] && named[j].type === 'other') j += d; if (j < 0 || j >= a.length) return ls;[a[i], a[j]] = [a[j], a[i]]; return a })
  const [wordMode, setWordMode] = useState(false) // "Colour words": drag across words on the picture to colour them
  const [wsel, setWsel] = useState(null)          // { lid, a, b, t }: selected range inside one line's raw text (t = that text when selected)
  // Re-colour text[a..b]: the old colour tags on those words are removed first, so choosing another colour REPLACES the old one
  // (colour tags are {p} {s} {#hex} closed by {/p} {/s} {/}; blur {b} is separate and untouched).
  const recolor = (text, a, b, open) => {
    const COL = /\{(p|s|#[0-9a-fA-F]{6})\}|\{\/(?:p|s)?\}/g
    const stackAt = (n) => { const st = []; for (const m of text.slice(0, n).matchAll(COL)) { if (m[1]) st.push(m[0]); else st.pop() } return st }
    const inner = text.slice(a, b).replace(COL, '')
    let t = text.slice(0, a) + '{/}'.repeat(stackAt(a).length) + (open ? open + inner + '{/}' : inner) + stackAt(b).join('') + text.slice(b)
    for (let p = ''; p !== t;) { p = t; t = t.replace(/\{(?:p|s|#[0-9a-fA-F]{6})\}\{\/(?:p|s)?\}/g, '') } // drop empty pairs
    return t
  }
  const lineTextRef = useRef({}); lineTextRef.current = Object.fromEntries(lines.map((l) => [l.id, l.text]))
  useEffect(() => { if (wsel && lineTextRef.current[wsel.lid] !== wsel.t) setWsel(null) }, [lines]) // text edited, undone or reloaded: drop the old selection
  // take the blur off the selected words only: close any open {b} before the selection, drop the {b} tags inside it, reopen after it
  const unblurWords = () => unTagWords('b')
  const unTagWords = (ch) => { // ch = 'b' (blur) or 'i' (italic)
    if (!wsel) return
    const l = lines.find((x) => x.id === wsel.lid); if (!l) return
    if (l.text !== wsel.t) { setWsel(null); setStatus('The text changed. Select the words again.'); return }
    const depthAt = (n) => { let d = 0; for (const m of l.text.slice(0, n).matchAll(new RegExp('\\{(/?)' + ch + '\\}', 'g'))) d = Math.max(0, d + (m[1] ? -1 : 1)); return d }
    const inner = l.text.slice(wsel.a, wsel.b).replace(new RegExp('\\{/?' + ch + '\\}', 'g'), '')
    const text = l.text.slice(0, wsel.a) + `{/${ch}}`.repeat(depthAt(wsel.a)) + inner + `{${ch}}`.repeat(depthAt(wsel.b)) + l.text.slice(wsel.b)
    patchLine(l.id, { text: text.split(`{${ch}}{/${ch}}`).join('') }) // drop the empty pairs this leaves behind
    setWsel(null)
  }
  const applyWords = (open, close) => {
    if (!wsel) return
    const l = lines.find((x) => x.id === wsel.lid); if (!l) return
    if (l.text !== wsel.t) { setWsel(null); setStatus('The text changed. Select the words again.'); return } // never splice at stale positions
    patchLine(l.id, { text: (open === '{b}' || open === '{i}') ? l.text.slice(0, wsel.a) + open + l.text.slice(wsel.a, wsel.b) + close + l.text.slice(wsel.b) : recolor(l.text, wsel.a, wsel.b, open) })
    setWsel(null)
  }
  const selRef = useRef(null)
  const wrapSel = (open, close) => {
    const s = selRef.current; if (!s || s.start === s.end) { setStatus('Select some text in a line first'); return }
    const l = lines.find((x) => x.id === s.id); if (!l) return
    patchLine(l.id, { text: (open === '{b}' || open === '{i}') ? l.text.slice(0, s.start) + open + l.text.slice(s.start, s.end) + close + l.text.slice(s.end) : recolor(l.text, s.start, s.end, open) })
    selRef.current = null
  }

  // export / project
  const toBlob = () => {
    const c = document.createElement('canvas')
    c.width = outW; c.height = outH
    draw(c.getContext('2d'), st, layout)
    return new Promise((r) => c.toBlob(r, 'image/png'))
  }
  const download = async () => {
    const b = await toBlob(); const a = document.createElement('a')
    a.href = URL.createObjectURL(b); a.download = `chatlog-${outW}x${outH}.png`; a.click(); URL.revokeObjectURL(a.href)
    setStatus(`Saved PNG at ${outW} × ${outH}`)
  }
  // Just the chat on a transparent background, cropped to the text, for use in another app
  const downloadChat = async () => {
    const boxes = layout.filter((L) => L.rows.length).map((L) => { const m = (12 + 3 * 0.38 * L.font + (L.b.solid ? (L.b.solidPad ?? 3) : 0)) * L.s; return [L.sx - m, L.sy - m, L.sx + L.sw + m, L.sy + L.sh + m] })
    if (!boxes.length) { setStatus('There is no chat to export yet'); return }
    const x0 = Math.max(0, Math.floor(Math.min(...boxes.map((q) => q[0])))), y0 = Math.max(0, Math.floor(Math.min(...boxes.map((q) => q[1]))))
    const x1 = Math.min(outW, Math.ceil(Math.max(...boxes.map((q) => q[2])))), y1 = Math.min(outH, Math.ceil(Math.max(...boxes.map((q) => q[3]))))
    if (x1 <= x0 || y1 <= y0) { setStatus('The chat is outside the picture'); return }
    try {
    const full = document.createElement('canvas'); full.width = outW; full.height = outH
    draw(full.getContext('2d'), st, layout, true)
    const c = document.createElement('canvas'); c.width = x1 - x0; c.height = y1 - y0
    c.getContext('2d').drawImage(full, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0)
    const b = await new Promise((res) => c.toBlob(res, 'image/png'))
    if (!b) throw new Error('no blob')
    const el = document.createElement('a'); el.href = URL.createObjectURL(b); el.download = 'chat-only.png'; el.click(); URL.revokeObjectURL(el.href)
    setStatus(`Saved the chat only (${c.width} × ${c.height}, transparent)`)
    } catch { setStatus('Could not make the chat-only PNG (the picture size may be too large for this browser)') }
  }
  const copy = async () => {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': await toBlob() })]); setStatus('Copied to clipboard') }
    catch { setStatus('Copy blocked by the browser - use Download instead') }
  }
  const saveProject = () => {
    const data = { v: 1, image: imgSrc, view, outW, outH, lines, blocks, hidden: hiddenArr, settings: { colors, font, lineH, outline, shadow, shadowBlur, defringe, wrapW } }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })); a.download = 'chatlog-project.json'; a.click()
  }
  const loadProject = (file) => {
    if (!file) return
    file.text().then((t) => {
      try {
        const d = JSON.parse(t), s = d.settings && typeof d.settings === 'object' ? d.settings : {}
        // validate everything first, so a bad file can never leave the app half-loaded or blank
        const num = (v) => typeof v === 'number' && Number.isFinite(v)
        const ok = d && num(d.outW) && num(d.outH) && d.outW >= 50 && d.outH >= 50 && d.outW <= 6000 && d.outH <= 6000 &&
          Array.isArray(d.lines) && d.lines.every((l) => l && typeof l.text === 'string' && num(l.id) && num(l.block) && typeof l.type === 'string') &&
          Array.isArray(d.blocks) && d.blocks.length > 0 && d.blocks.every((b) => b && num(b.id) && num(b.x) && num(b.y)) &&
          (!d.view || (num(d.view.x) && num(d.view.y) && num(d.view.scale) && d.view.scale > 0))
        if (!ok) throw new Error('bad project')
        // only embedded images are accepted (no remote URLs)
        if (d.image && !(typeof d.image === 'string' && d.image.startsWith('data:image/'))) throw new Error('bad image')
        const blockIds = new Set(d.blocks.map((b) => b.id))
        // rebuild every line from known fields only (a wrong-typed name/type can no longer crash rendering)
        const lines2 = d.lines.map((l) => ({
          id: l.id, text: l.text, block: blockIds.has(l.block) ? l.block : d.blocks[0].id,
          type: TYPES.includes(l.type) ? l.type : 'other',
          name: typeof l.name === 'string' ? l.name.slice(0, 60) : null,
          bang: !!l.bang, override: !!l.override,
        }))
        const colors2 = { ...DEFAULT_COLORS }
        if (s.colors && typeof s.colors === 'object') for (const k of Object.keys(DEFAULT_COLORS)) if (/^#[0-9a-fA-F]{6}$/.test(s.colors[k])) colors2[k] = s.colors[k]
        bumpIds(Math.max(0, ...lines2.map((l) => l.id), ...d.blocks.map((b) => b.id)))
        setOutW(d.outW); setOutH(d.outH); setPreset(null); setLines(lines2); setBlocks(d.blocks.map((b) => ({ id: b.id, x: clampN(b.x, -2000, 8000, 10), y: clampN(b.y, -2000, 8000, 5), bottom: !!b.bottom, gradient: b.gradient !== false, opacity: clampN(b.opacity, 0, 1, 0.5), solid: b.solid === true, solidA: clampN(b.solidA, 0.1, 1, 1), solidPad: clampN(b.solidPad, 0, 40, 3), solidR: clampN(b.solidR, 0, 60, 0), solidJoin: b.solidJoin === true, font: clampN(b.font, 0, 60, 0), lineH: clampN(b.lineH, 0, 80, 0), wrapW: clampN(b.wrapW, 0, 6000, 0) }))); setSel(null)
        setHiddenArr(Array.isArray(d.hidden) ? d.hidden.filter((h) => typeof h === 'string') : [])
        setColors(colors2); setFont(clampN(s.font, 6, 60, 12)); setLineH(clampN(s.lineH, 6, 80, 15)); setOutline(clampN(s.outline, 0, 5, 1.5)); setShadowBlur(clampN(s.shadowBlur, 0, 5, 0)); setDefringe(clampN(s.defringe, 0, 2, 0))
        setShadow(s.shadow ?? true); setWrapW(clampN(s.wrapW, 0, 6000, 0))
        if (d.image) setImage(d.image, () => setView(d.view ? { x: clampN(d.view.x, -1e5, 1e5, 0), y: clampN(d.view.y, -1e5, 1e5, 0), scale: clampN(d.view.scale, 0.01, 50, 1) } : { x: 0, y: 0, scale: 1 }))
        setStatus('Project loaded')
      } catch { setStatus('Could not read that project file') }
    })
  }

  // ---- undo / redo (lines, blocks, hidden characters) ----
  const hist = useRef({ past: [], future: [], cur: null })
  const docRef = useRef(null); docRef.current = { lines, blocks, hiddenArr }
  const commitHist = () => {
    const h = hist.current, s = JSON.stringify(docRef.current)
    if (h.cur === null) { h.cur = s; return }
    if (s !== h.cur) { h.past.push(h.cur); if (h.past.length > 100) h.past.shift(); h.cur = s; h.future = []; setHv((v) => v + 1) }
  }
  useEffect(() => { const t = setTimeout(commitHist, 350); return () => clearTimeout(t) }, [lines, blocks, hiddenArr])
  const applyDoc = (s) => {
    const d = JSON.parse(s)
    hist.current.cur = s
    setLines(d.lines); setBlocks(d.blocks); setHiddenArr(d.hiddenArr)
    setRaw(d.lines.map((l) => (l.bang ? '[!] ' : '') + l.text).join('\n'))
    setHv((v) => v + 1)
  }
  const undo = () => { commitHist(); const h = hist.current; if (!h.past.length) return; h.future.push(h.cur); applyDoc(h.past.pop()) }
  const redo = () => { const h = hist.current; if (!h.future.length) return; h.past.push(h.cur); applyDoc(h.future.pop()) }
  const canUndo = hist.current.past.length > 0, canRedo = hist.current.future.length > 0

  // ---- looks ----
  const applyLook = (s) => {
    const c = cleanLook(s)
    if (c.font !== undefined) setFont(c.font)
    if (c.outline !== undefined) setOutline(c.outline)
    if (c.shadowBlur !== undefined) setShadowBlur(c.shadowBlur)
    if (c.defringe !== undefined) setDefringe(c.defringe)
    if (c.shadow !== undefined) setShadow(c.shadow)
    if (c.keepSpacing !== undefined) setKeepSpacing(c.keepSpacing)
    if (c.autoFit !== undefined) setAutoFit(c.autoFit)
    if (c.guessMix !== undefined) setGuessMix(c.guessMix)
    if (c.starStyle !== undefined) setStarStyle(c.starStyle)
    if (c.wrapW !== undefined) setWrapW(c.wrapW)
    if (c.colors) setColors({ ...DEFAULT_COLORS, ...freshColors(c.colors) })
    setStatus('Look applied')
  }
  const saveLook = () => {
    const name = lookName.trim().slice(0, 30)
    if (!name) { setStatus('Give the look a name first'); return }
    const next = [...looks.filter((l) => l.name !== name), { name, s: cleanLook({ font, outline, shadowBlur, defringe, shadow, keepSpacing, autoFit, guessMix, starStyle, wrapW, colors }) }].slice(-12)
    setLooks(next); setLookName('')
    try { localStorage.setItem(LOOKS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
    setStatus('Look saved')
  }
  const removeLook = (name) => {
    const next = looks.filter((l) => l.name !== name); setLooks(next)
    try { localStorage.setItem(LOOKS_KEY, JSON.stringify(next)) } catch { /* ignore */ }
  }

  // ---- keyboard shortcuts and pasting a screenshot from the clipboard ----
  const nudge = (dx, dy) => {
    if (sel == null) return
    const l = layoutRef.current.find((x) => x.b.id === sel); if (!l) return
    setBlocks((bs) => bs.map((b) => b.id === sel ? { ...b, bottom: false, x: Math.round(b.x + dx), y: Math.round(l.ty + dy) } : b))
  }
  const act = useRef({}); act.current = { undo, redo, download, loadFile, nudge, hasSel: sel != null && !wordMode, hasImg: !!img }
  const tabRef = useRef(tab); tabRef.current = tab
  useEffect(() => {
    const typing = (t) => t && (t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'checkbox', 'color', 'file', 'button'].includes(t.type)))
    const onKey = (e) => {
      const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
      if (e.key === 'Escape') { setSel(null); setWsel(null); setShowKeys(false); return }
      if (mod && k === 's') { e.preventDefault(); if (act.current.hasImg) act.current.download(); return }
      if (typing(e.target)) return // inside a text box the browser's own undo and arrow keys stay in charge
      if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) act.current.redo(); else act.current.undo(); return }
      if (mod && k === 'y') { e.preventDefault(); act.current.redo(); return }
      const step = e.shiftKey ? 10 : 1
      const dir = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key]
      if (dir && !mod && act.current.hasSel && e.target?.tagName !== 'INPUT') { e.preventDefault(); act.current.nudge(dir[0], dir[1]) }
    }
    const onPaste = (e) => {
      const it = [...(e.clipboardData?.items || [])].find((x) => x.kind === 'file' && x.type.startsWith('image/'))
      if (it) { e.preventDefault(); act.current.loadFile(it.getAsFile()) }
    }
    window.addEventListener('keydown', onKey); window.addEventListener('paste', onPaste)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste) }
  }, [])

  // the line that is open in the Lines list, outlined on the picture
  const hl = (() => {
    if (openLine == null || tab !== 'chat' || chatView !== 'lines') return null
    for (const L of layout) {
      const idx = L.rows.map((r, i) => (r.lid === openLine ? i : -1)).filter((i) => i >= 0)
      if (idx.length) return { left: L.sx, top: (L.ty + idx[0] * L.lineH) * L.s, w: Math.max(...idx.map((i) => L.rows[i].w)) * L.s, h: idx.length * L.lineH * L.s }
    }
    return null
  })()

  const num = (set, min = 1) => (e) => set(Math.max(min, parseInt(e.target.value) || min))
  const selL = layout.find((l) => l.b.id === sel)
  const zoomBy = (f) => { setZoom(Math.min(4, Math.max(0.1, Math.round(Z * f * 100) / 100))); setFitMode(false) }
  const zoomByRef = useRef(zoomBy); zoomByRef.current = zoomBy
  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="logo">RP</span><div><b>Chatlog Editor</b><small>Roleplay screenshots, done in seconds</small></div></div>
        <div className="actions">
          <button className="btn icon-btn" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">↶</button>
          <button className="btn icon-btn" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">↷</button>
          <span className="sep" />
          <button className="btn ghost" onClick={saveProject} title="Save everything as a project file">Save</button>
          <label className="btn ghost" title="Open a saved project file">Open<input type="file" accept=".json" hidden onChange={(e) => { loadProject(e.target.files[0]); e.target.value = '' }} /></label>
          <span className="sep" />
          <button className="btn" onClick={copy}>Copy image</button>
          <button className="btn" onClick={downloadChat} title="Download only the chat, with a transparent background, to use in another app">Chat only PNG</button>
          <button className="btn primary" onClick={download} title="Download the PNG (Ctrl+S)">Download {outW}×{outH}</button>
          <button className="btn ghost icon-btn" onClick={() => setShowKeys((v) => !v)} title="Keyboard shortcuts" aria-label="Keyboard shortcuts">?</button>
        </div>
        {showKeys && (
          <div className="keys" role="dialog" aria-label="Keyboard shortcuts">
            <h3>Shortcuts</h3>
            <div className="krow"><span><kbd>Ctrl</kbd> <kbd>Z</kbd></span>Undo</div>
            <div className="krow"><span><kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Z</kbd></span>Redo</div>
            <div className="krow"><span><kbd>Ctrl</kbd> <kbd>V</kbd></span>Paste a screenshot</div>
            <div className="krow"><span><kbd>Ctrl</kbd> <kbd>S</kbd></span>Download the PNG</div>
            <div className="krow"><span><kbd>←</kbd> <kbd>↑</kbd> <kbd>→</kbd> <kbd>↓</kbd></span>Nudge the selected block</div>
            <div className="krow"><span><kbd>Shift</kbd> + arrows</span>Nudge by 10</div>
            <div className="krow"><span><kbd>Esc</kbd></span>Deselect</div>
          </div>
        )}
      </header>

      <div className="main">
        <div ref={stageRef} className={'stage' + (over ? ' over' : '')}
          onPointerDown={(e) => { if (!e.target.closest('canvas, .selbox, .empty, .stagebar, .toast')) setSel(null) }}
          onDragOver={(e) => { e.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); loadFile(e.dataTransfer.files[0]) }}>
          <div className="stagebar">
            <span className="dim">{outW} × {outH} px</span>
            <span className="grow" />
            <span className="dim">Chat size</span>
            <input className="sizeslider" type="range" min="0.3" max="1.5" step="0.05" value={chatSize} title="Make the whole chat smaller or bigger (line breaks stay the same)"
              onChange={(e) => setSizes({ ...sizes, [sizeKey]: +e.target.value })} />
            <span className="dim val">{Math.round(chatSize * 100)}%</span>
            <button className="link" onClick={() => setSizes({ ...sizes, [sizeKey]: 1 })}>Reset</button>
            <span className="sep" />
            <button className={'pill' + (wordMode ? ' on' : '')} onClick={() => { setWordMode(!wordMode); setWsel(null) }}
              title="Drag across words on the picture to colour or blur them">Colour words</button>
            <span className="sep" />
            <span className="dim">Preview</span>
            <div className="seg">
              <button onClick={() => zoomBy(1 / 1.25)} title="Zoom out the preview">−</button>
              <button className="pct" onClick={() => { setZoom(1); setFitMode(false) }} title="Click for 100%">{Math.round(Z * 100)}%</button>
              <button onClick={() => zoomBy(1.25)} title="Zoom in the preview">+</button>
              <button className={fitMode ? 'on' : ''} onClick={() => setFitMode(true)} title="Fit the whole screenshot in the window">Fit</button>
            </div>
          </div>
          <div className="canvaswrap" ref={wrapRef}>
            <div style={{ position: 'relative', width: outW * Z, height: outH * Z }}>
              <canvas ref={canvasRef} style={{ width: outW * Z, height: outH * Z }}
                className={(drag ? 'drag' : '') + (wordMode ? ' wordmode' : '')}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} />
              {wsel && (() => {
                const rects = []
                let nWords = 0, nBlur = 0, nItal = 0
                for (const L of layout) L.rows.forEach((r, i) => {
                  if (r.lid !== wsel.lid) return
                  let x = 0, x0 = null, x1 = 0
                  for (const w of r.words) { if (w.ri >= wsel.a && w.ri + w.text.length <= wsel.b) { if (x0 === null) x0 = x; x1 = x + w.w; if (!/^\s+$/.test(w.text)) { nWords++; if (w.blur) nBlur++; if (w.ti) nItal++ } } x += w.w }
                  if (x0 !== null) rects.push({ L, i, x0, x1 })
                })
                if (!rects.length) return null
                const f = rects[0], bx = (f.L.sx + f.x0 * f.L.s) * Z, by = (f.L.ty + f.i * f.L.lineH) * f.L.s * Z
                // menu sits under the whole text block so it never covers the lines (above it only if there is no room below)
                const belowY = (f.L.sy + f.L.sh) * Z + 16, aboveY = f.L.sy * Z - 50, below = belowY + 40 <= outH * Z || aboveY < 0
                return (<>
                  {rects.map((q) => <div key={q.i} className="wordhl" style={{ left: (q.L.sx + q.x0 * q.L.s) * Z - 1, top: (q.L.ty + q.i * q.L.lineH) * q.L.s * Z, width: (q.x1 - q.x0) * q.L.s * Z + 2, height: q.L.lineH * q.L.s * Z }} />)}
                  <div className="wordtool" style={{ left: Math.max(0, Math.min(bx - 4, outW * Z - 330)), top: below ? belowY : Math.max(0, aboveY) }} onPointerDown={(e) => e.stopPropagation()}>
                    <button className="pill" onClick={() => applyWords('{p}', '{/p}')}><i className="dotc" style={{ background: colors.emote }} />Emote</button>
                    <button className="pill" onClick={() => applyWords('{s}', '{/s}')}><i className="dotc" style={{ background: colors.say }} />Speech</button>
                    <input type="color" value={wrapColor} onChange={(e) => setWrapColor(e.target.value)} title="Custom colour" />
                    <button className="pill" onClick={() => applyWords(`{${wrapColor}}`, '{/}')}>Colour</button>
                    <button className="pill" onClick={() => { const l = lines.find((x) => x.id === wsel.lid); if (l) applyWords(`{${colors[l.type] || colors.other}}`, '{/}') }} title="Use the line's normal colour">Normal</button>
                    {nWords > 0 && nItal === nWords
                      ? <button className="pill on" onClick={() => unTagWords('i')} title="Take the italics off the selected words"><i>I</i> Italic</button>
                      : <button className="pill" onClick={() => applyWords('{i}', '{/i}')} title="Italic, for in-character talk (separate from emotes)"><i>I</i> Italic</button>}
                    {nWords > 0 && nBlur === nWords
                      ? <button className="pill on" onClick={unblurWords} title="Take the blur off the selected words">Unblur</button>
                      : <button className="pill" onClick={() => applyWords('{b}', '{/b}')} title="Blur the selected words">Blur</button>}
                  </div>
                </>)
              })()}
              {!wordMode && selL && selL.rows.length > 0 && (
                <div className="selbox" style={{ left: selL.sx * Z - 11, top: selL.sy * Z - 6, width: selL.sw * Z + 22, height: selL.sh * Z + 12 }}>
                  {HANDLES.map((h) => (
                    <div key={h} className={'handle h-' + h}
                      title={h.length === 2 ? 'Drag to scale the block' : (h === 'n' || h === 's') ? 'Drag to change line spacing' : 'Drag to change the width'}
                      onPointerDown={startResize(h)} onPointerMove={onMove} onPointerUp={onUp} />
                  ))}
                </div>
              )}
              {hl && (
                <div className="linehl" style={{ left: (hl.left - 2) * Z, top: (hl.top - 1) * Z, width: (hl.w + 4) * Z, height: (hl.h + 2) * Z }} />
              )}
              {!img && (
                <div className="empty">
                  <div className="emptyicon">+</div>
                  <h2>Start with your screenshot</h2>
                  <p>Drop it here, or press <kbd>Ctrl</kbd> + <kbd>V</kbd> to paste it from the clipboard. Everything stays on your computer.</p>
                  <div className="steps">
                    <div><b>1. Screenshot</b>Drop or paste it</div>
                    <div><b>2. Chatlog</b>Paste the text in the Chatlog tab</div>
                  </div>
                  <label className="btn primary">Choose image<input type="file" accept="image/*" hidden onChange={(e) => loadFile(e.target.files[0])} /></label>
                </div>
              )}
            </div>
          </div>
          <div className="hint center">{wordMode ? 'Colour words is on: click or drag across words on the picture to colour or blur them. Click the button again to move text again.' : 'Scroll on the dark area to zoom the view · scroll on the picture to zoom inside the frame · drag text to move it · click a word to colour or blur it (Shift+click to extend)'}</div>
          {status && <div className="toast">{status}</div>}
        </div>

        <aside className="side">
          <nav className="tabs">{TABS.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>)}</nav>
          <div className="tabbody">

            {tab === 'image' && (<>
              <section className="card">
                <h3>Screenshot</h3>
                <label className="btn wide">{img ? 'Replace image' : 'Choose image'}<input type="file" accept="image/*" hidden onChange={(e) => loadFile(e.target.files[0])} /></label>
                <p className="hint">Or drop a file anywhere on the preview.</p>
              </section>
              <section className="card">
                <h3>Output size</h3>
                <div className="grid2">
                  <label className="fld">Width<input type="number" value={outW} onChange={num((w) => setSize(w, outH))} /></label>
                  <label className="fld">Height<input type="number" value={outH} onChange={num((h) => setSize(outW, h))} /></label>
                </div>
                <div className="chips">
                  <button className={'chip' + (preset === '460' ? ' on' : '')} onClick={() => setSize(460, img ? Math.round(460 * img.height / img.width) : outH, '460')}>460 wide</button>
                  <button className={'chip' + (preset === '800' ? ' on' : '')} onClick={() => setSize(800, 600, '800')}>800 × 600</button>
                  <button className={'chip' + (preset === '600' ? ' on' : '')} onClick={() => setSize(600, 720, '600')}>600 × 720</button>
                  <button className={'chip' + (preset === '500' ? ' on' : '')} onClick={() => setSize(500, 650, '500')}>500 × 650</button>
                </div>
                <button className="btn wide" onClick={() => img && fit(img, outW, outH)} disabled={!img}>Re-fit image to frame</button>
                <p className="hint">Exported at exactly this size, 1:1.</p>
              </section>
            </>)}

            {tab === 'chat' && (<>
              <div className="row subtabs">
                <button className={'pill' + (chatView === 'paste' ? ' on' : '')} onClick={() => setChatView('paste')}>Paste</button>
                <button className={'pill' + (chatView === 'lines' ? ' on' : '')} onClick={() => setChatView('lines')}>Lines · {lines.length - filtered}</button>
                <span className="grow" />
                {icOnly && filtered > 0 && <span className="dim">{filtered} out-of-character hidden</span>}
              </div>

              {chatView === 'paste' && (<>
                <section className="card">
                  <div className="cardhead"><h3>Chatlog</h3>
                    <span className="grow" />
                    <button className="link" onClick={() => pasteLog(SAMPLE)}>Try a sample</button>
                    <button className="link" onClick={() => pasteLog('')}>Clear</button></div>
                  <textarea className="paste" value={raw} onChange={(e) => pasteLog(e.target.value)} spellCheck={false}
                    placeholder="Paste your chatlog here. Timestamps are removed, lines are coloured, and out-of-character lines are filtered automatically." />
                  <div className="stat"><b>{lines.length - filtered}</b> in-character lines{filtered > 0 && <> · <b>{filtered}</b> other filtered</>}</div>
                  <label className="switch"><input type="checkbox" checked={icOnly} onChange={(e) => setIcOnly(e.target.checked)} />
                    <span>Only use in-character lines</span></label>
                  {lines.length > 0 && <button className="btn sm" style={{ marginTop: 10 }} onClick={() => setChatView('lines')}>Edit the lines</button>}
                </section>

                {names.length > 0 && (
                  <section className="card">
                    <h3>Characters</h3>
                    <div className="chips">
                      {names.map((n) => (
                        <button key={n} className={'chip toggle' + (hidden.has(n) ? '' : ' on')}
                          onClick={() => setHiddenArr(hidden.has(n) ? hiddenArr.filter((x) => x !== n) : [...hiddenArr, n])}>{n}</button>
                      ))}
                    </div>
                    <p className="hint">Click a name to hide or show their lines.</p>
                  </section>
                )}
              </>)}

              {chatView === 'lines' && (lines.length === 0 ? (
                <section className="card">
                  <h3>No lines yet</h3>
                  <p className="hint">Paste a chatlog first, then edit its lines here.</p>
                  <button className="btn sm" onClick={() => setChatView('paste')}>Go to Paste</button>
                </section>
              ) : (
                <section className="card lines">
                  {named.map((l, i) => (icOnly && l.type === 'other') ? null : (
                    <div key={l.id} className={'lnwrap' + ((l.name && hidden.has(l.name)) ? ' off' : '')}>
                      <div className={'lnrow' + (openLine === l.id ? ' act' : '')} role="button" tabIndex={0}
                        onClick={() => { const o = openLine === l.id ? null : l.id; setOpenLine(o); if (o != null) setSel(l.block) }}
                        onKeyDown={(e) => { if (e.key === 'Enter') { const o = openLine === l.id ? null : l.id; setOpenLine(o); if (o != null) setSel(l.block) } }}>
                        <span className="d" style={{ background: colors[l.type] || colors.other }} />
                        <span className="tg">{l.type}</span>
                        <span className="tx">{(l.bang ? '[!] ' : '') + l.text}</span>
                        <span className="dim">{openLine === l.id ? '⌃' : '⌄'}</span>
                      </div>
                      {openLine === l.id && (
                        <div className="lnedit">
                          <textarea className="lt" rows={2} autoFocus value={l.text} spellCheck={false}
                            onChange={(e) => editText(l, e.target.value)}
                            onSelect={(e) => { selRef.current = { id: l.id, start: e.target.selectionStart, end: e.target.selectionEnd } }} />
                          <div className="tool">
                            <button className="pill" title="Make the selected words emote colour" onClick={() => wrapSel('{p}', '{/p}')}><i className="dotc" style={{ background: colors.emote }} />Emote</button>
                            <button className="pill" title="Make the selected words speech colour" onClick={() => wrapSel('{s}', '{/s}')}><i className="dotc" style={{ background: colors.say }} />Speech</button>
                            <input type="color" value={wrapColor} onChange={(e) => setWrapColor(e.target.value)} title="Custom colour" />
                            <button className="pill" title="Colour the selected words with the custom colour" onClick={() => wrapSel(`{${wrapColor}}`, '{/}')}>Colour</button>
                            <button className="pill" title="Italic, for in-character talk (separate from emotes)" onClick={() => wrapSel('{i}', '{/i}')}><i>I</i> Italic</button>
                            <button className="pill" title="Blur the selected words (hide names, numbers...)" onClick={() => wrapSel('{b}', '{/b}')}>Blur</button>
                          </div>
                          <p className="hint" style={{ margin: '6px 0 0' }}>Select words in the box above, then pick a colour or blur. Or just click a word on the screenshot itself; Shift+click extends the selection.</p>
                          <div className="tool" style={{ marginTop: 8 }}>
                            <label className="fld inl">Block<select value={l.block} onChange={(e) => patchLine(l.id, { block: +e.target.value })}>{blocks.map((b, bi) => <option key={b.id} value={b.id}>{bi + 1}</option>)}</select></label>
                            <label className="fld inl">Type<select value={l.type} onChange={(e) => patchLine(l.id, { type: e.target.value, override: true })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
                            <label className="chk"><input type="checkbox" checked={l.bang} onChange={(e) => patchLine(l.id, { bang: e.target.checked })} />[!]</label>
                          </div>
                          <div className="tool" style={{ marginTop: 8 }}>
                            <button className="pill" onClick={() => move(i, -1)} title="Move this line up">↑ Up</button>
                            <button className="pill" onClick={() => move(i, 1)} title="Move this line down">↓ Down</button>
                            <span className="grow" />
                            <button className="pill" onClick={() => splitBefore(i)} title="Start a new text block at this line">Split here</button>
                            <button className="pill danger" onClick={() => { setOpenLine(null); setLines((ls) => ls.filter((x) => x.id !== l.id)) }} title="Delete this line">Delete</button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                  <p className="hint" style={{ padding: '6px 8px 4px' }}>Click a line to edit it. It's outlined on the picture while open, and clicking text on the picture opens its line.</p>
                </section>
              ))}
            </>)}

            {tab === 'blocks' && (<>
              {blocks.map((b, i) => (
                <section key={b.id} className={'card block' + (b.id === sel ? ' sel' : '')} onClick={() => setSel(b.id)}>
                  <div className="cardhead"><h3>Block {i + 1}</h3><span className="dim">{lines.filter((l) => l.block === b.id).length} lines</span><span className="grow" />
                    <button className="btn sm danger" onClick={() => removeBlock(b.id)} disabled={blocks.length < 2}>Remove</button></div>
                  <div className="subtabs row" style={{ marginBottom: 10 }}>
                    <button className="pill" onClick={() => snap(b.id, 'top')}>Snap to top</button>
                    <button className="pill" onClick={() => snap(b.id, 'bottom')}>Snap to bottom</button>
                  </div>
                  <div className="grid2">
                    <label className="fld">X<input type="number" value={b.x} onChange={(e) => patchBlock(b.id, { x: +e.target.value || 0 })} /></label>
                    <label className="fld">Y<input type="number" value={Math.round(layout.find((l) => l.b.id === b.id)?.ty ?? b.y)} onChange={(e) => patchBlock(b.id, { y: +e.target.value || 0, bottom: false })} /></label>
                    <label className="fld">Font size<input type="number" value={b.font || font} onChange={(e) => { const f = Math.max(6, +e.target.value || 6), ol = b.lineH || lineH, of = b.font || font; patchBlock(b.id, { font: f, lineH: Math.max(6, Math.round(ol * f / of)) }) }} /></label>
                    <label className="fld">Line height<input type="number" disabled={keepSpacing} value={keepSpacing ? Math.round((b.font || font) * 1.25 * 10) / 10 : (b.lineH || lineH)} onChange={(e) => patchBlock(b.id, { lineH: Math.max(6, +e.target.value || 6) })} /></label>
                    <label className="fld">Wrap width<input type="number" value={b.wrapW || wrapW || Math.max(40, designW - b.x - 10)} onChange={(e) => patchBlock(b.id, { wrapW: Math.max(20, +e.target.value || 20) })} /></label>
                    <div className="fld"><span>&nbsp;</span><button className="btn" onClick={() => patchBlock(b.id, { font: 0, lineH: 0, wrapW: 0 })}>Reset size</button></div>
                  </div>
                  <label className="switch"><input type="checkbox" checked={b.gradient} onChange={(e) => patchBlock(b.id, { gradient: e.target.checked })} /><span>Dark gradient behind text</span></label>
                  <label className="switch"><input type="checkbox" checked={!!b.solid} onChange={(e) => patchBlock(b.id, { solid: e.target.checked })} /><span>Solid black background behind text</span></label>
                  {b.solid && <div className="row"><span className="dim">Opacity</span><input type="range" min="0.1" max="1" step="0.05" value={b.solidA ?? 1} onChange={(e) => patchBlock(b.id, { solidA: +e.target.value })} /><span className="val">{Math.round((b.solidA ?? 1) * 100)}%</span></div>}
                  {b.solid && <div className="row"><span className="dim">Padding</span><input type="range" min="0" max="40" step="1" value={b.solidPad ?? 3} onChange={(e) => patchBlock(b.id, { solidPad: +e.target.value })} /><span className="val">{b.solidPad ?? 3}px</span></div>}
                  {b.solid && <div className="row"><span className="dim">Rounding</span><input type="range" min="0" max="30" step="1" value={b.solidR ?? 0} onChange={(e) => patchBlock(b.id, { solidR: +e.target.value })} /><span className="val">{b.solidR ?? 0}px</span></div>}
                  {b.solid && <label className="switch"><input type="checkbox" checked={!!b.solidJoin || (b.solidR ?? 0) > 0} disabled={(b.solidR ?? 0) > 0} onChange={(e) => patchBlock(b.id, { solidJoin: e.target.checked })} /><span>One box around all lines{(b.solidR ?? 0) > 0 ? ' (always on with rounding)' : ''}</span></label>}
                  {b.gradient && <div className="row"><span className="dim">Strength</span><input type="range" min="0" max="1" step="0.05" value={b.opacity} onChange={(e) => patchBlock(b.id, { opacity: +e.target.value })} /><span className="val">{Math.round(b.opacity * 100)}%</span></div>}
                  <h4>Text</h4>
                  <BlockText block={b} lines={lines.filter((l) => l.block === b.id)} onCommit={setBlockText} />
                </section>
              ))}
              <button className="btn wide" onClick={addBlock}>+ Add text block</button>
              <p className="hint">Tip: in the Chatlog tab, "Start a new block here" splits the text for you.</p>
            </>)}

            {tab === 'style' && (<>
              <section className="card">
                <h3>Looks</h3>
                <div className="chips">{PRESET_LOOKS.map((p) => <button key={p.name} className="chip" onClick={() => applyLook(p.s)}>{p.name}</button>)}</div>
                {looks.length > 0 && (<>
                  <div className="dim" style={{ margin: '6px 0 2px' }}>My looks</div>
                  <div className="chips">{looks.map((l) => (
                    <span className="chip mine" key={l.name}><button className="linkbtn" onClick={() => applyLook(l.s)}>{l.name}</button><button className="icon" title="Delete this look" onClick={() => removeLook(l.name)}>✕</button></span>
                  ))}</div>
                </>)}
                <div className="row"><input value={lookName} onChange={(e) => setLookName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveLook() }} placeholder="Name this look" maxLength={30} style={{ flex: 1 }} /><button className="btn sm" onClick={saveLook}>Save mine</button></div>
                <p className="hint">Saves your text size, outline, shadow and colours in this browser, so every screenshot can match.</p>
              </section>
              <section className="card">
                <h3>Text</h3>
                <div className="row"><span className="lbl">Font size</span><input type="range" min="8" max="40" value={font} onChange={(e) => setFont(+e.target.value)} /><span className="val">{font}</span></div>
                <div className="row"><span className="lbl">Line height</span><input type="range" min="8" max="30" disabled={keepSpacing} value={lineH} onChange={(e) => setLineH(+e.target.value)} /><span className="val">{lineH}</span></div>
                <div className="row"><span className="lbl">*Stars*</span>
                  <select value={starStyle} onChange={(e) => setStarStyle(e.target.value)} title="What text between *stars* in a line looks like">
                    <option value="emote">Emote colour (like the game)</option>
                    <option value="italic">Italic</option>
                  </select></div>
                <label className="switch"><input type="checkbox" checked={guessMix} onChange={(e) => setGuessMix(e.target.checked)} /><span>Guess emote / speech mixes when the log has no stars</span></label>
                <label className="switch"><input type="checkbox" checked={autoFit} onChange={(e) => setAutoFit(e.target.checked)} /><span>Fit chat to picture size (same line breaks at any size)</span></label>
                <label className="switch"><input type="checkbox" checked={keepSpacing} onChange={(e) => setKeepSpacing(e.target.checked)} /><span>Keep native GTA:W spacing (line height 1.25 × font)</span></label>
                <div className="row"><span className="lbl">Outline</span><input type="range" min="0" max="5" step="0.05" value={outline} onChange={(e) => setOutline(+e.target.value)} /><span className="val">{outline}</span></div>
                <div className="row"><span className="lbl">Shadow blur</span><input type="range" min="0" max="5" step="0.25" value={shadowBlur} disabled={!shadow} onChange={(e) => setShadowBlur(+e.target.value)} /><span className="val">{shadowBlur}</span></div>
                <div className="row"><span className="lbl" title="Keeps the black outline a hair away from the letter edge. Opens up small holes (C, A, 8) and thin marks (-).">Edge gap</span><input type="range" min="0" max="2" step="0.05" value={defringe} onChange={(e) => setDefringe(+e.target.value)} /><span className="val">{defringe}</span></div>
                <p className="hint">Thin letters and small holes (A, B, e, 8, @) stay clearer with a lower outline or a bit of edge gap.</p>
                <button className="btn sm" onClick={() => { setOutline(1.5); setShadowBlur(0); setDefringe(0) }}>Reset outline</button>
                <label className="switch"><input type="checkbox" checked={shadow} onChange={(e) => setShadow(e.target.checked)} /><span>Soft drop shadow</span></label>
                <div className="row"><span className="lbl">Wrap width</span><input type="number" value={wrapW || designW - 20} onChange={(e) => setWrapW(Math.max(20, +e.target.value || 0))} /><button className="btn sm" onClick={() => setWrapW(0)}>Auto</button></div>
              </section>
              <section className="card">
                <div className="cardhead"><h3>Colours</h3><span className="grow" /><button className="link" onClick={() => setColors(DEFAULT_COLORS)}>Reset</button></div>
                <div className="swatches">
                  {wsel && <p className="hint" style={{ gridColumn: '1 / -1', margin: 0 }}>Words are selected: click a colour below to use it on them. Press Esc to go back to editing the colours.</p>}
                  {Object.keys(COLOR_LABELS).map((k) => (
                    <label className="sw" key={k} title={wsel ? 'Colour the selected words with this colour' : undefined}
                      onClick={(e) => { if (wsel) { e.preventDefault(); applyWords(`{${colors[k]}}`, '{/}') } }}>
                      <input type="color" value={colors[k]} onChange={(e) => setColors({ ...colors, [k]: e.target.value.toUpperCase() })} />
                      <span>{COLOR_LABELS[k]}<small>{colors[k]}</small></span>
                    </label>
                  ))}
                </div>
              </section>
            </>)}

          </div>
        </aside>
      </div>
    </div>
  )
}
