import { hasChords, isChord, isChordLine, mergeChordLine } from './chords'
import type { BlockKind, ParseResult, ParseWarning, SongBlock } from './types'
import {
  matchVoiceMarker,
  rangesOf,
  sameVoices,
  voicedText,
  type VoicedLine,
} from './voices'

/** A line that is only `[Something]` opens a new block. */
const BRACKETED_HEADER = /^\s*\[\s*([^\]]+?)\s*\]\s*$/

/** The part names we accept unbracketed. Kept in step with `KIND_RULES`. */
const PART_WORDS =
  'pre[\\s-]?coro|pre[\\s-]?chorus|coro|chorus|estribillo|refr[a\u00e1]n|refrain|' +
  'verso|verse|estrofa|puente|bridge|intro|introducci[o\u00f3]n|final|outro|cierre|' +
  'tag|repetir|repite|coda|remate'

/**
 * A line that is JUST a part name opens a block too — `Coro`, `Verso 2`,
 * `Pre-coro:`, `(Puente)`. That is how lyrics sites print it and how singers
 * type it; demanding brackets turned whole songs into a single "Intro" block.
 *
 * Deliberately narrow: only these words, optionally numbered, count. A lyric
 * line is never just the word "Coro", so this cannot swallow real lyrics.
 */
const BARE_HEADER = new RegExp(
  `^\\s*\\(?\\s*((?:${PART_WORDS})(?:\\s*(?:\\d{1,2}|[ivx]{1,3}))?)\\s*:?\\s*\\)?\\s*$`,
  'i',
)

/**
 * The label this line opens, or null if it is lyrics. `[E]` alone on a line is
 * an intro chord, not a part called "E".
 */
export function matchHeader(line: string): string | null {
  const label = (line.match(BRACKETED_HEADER) ?? line.match(BARE_HEADER))?.[1] ?? null
  return label !== null && isChord(label) ? null : label
}

/**
 * Invisible characters that copying from a web page drags along — Safari on
 * iPhone copying from chord sites leaves a zero-width space on every line.
 * A line ending in one is no longer "only chords" nor "only [Part]", so
 * nothing in it is recognised. Zero-width joiner (U+200D) stays: emoji use it.
 */
const INVISIBLE = /[\u00AD\u200B\u200C\u200E\u200F\u2060\uFEFF]/g
/** Windows/old-Mac line ends and Unicode line/paragraph separators. */
const ODD_BREAK = /\r\n?|[\u2028\u2029]/g

/** Text as typed: plain `\n` line breaks and no invisible characters. */
export function cleanText(raw: string): string {
  return raw.replace(ODD_BREAK, '\n').replace(INVISIBLE, '')
}

/**
 * Turns a "chords above the lyrics" sheet — the way chord sites print it —
 * into chords inside the lyric line. Text that has no chord lines comes back
 * unchanged, so this is safe to run on anything.
 *
 * A chord line only joins the line below when that line is lyrics: never a
 * part name, a voice marker, a blank or another chord line. Otherwise it
 * stays on its own as `[E]  [B]`.
 */
export function inlineChords(raw: string): string {
  const lines = cleanText(raw).split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!isChordLine(line)) {
      out.push(line)
      continue
    }
    const next = lines[i + 1]
    const isLyric =
      next !== undefined &&
      next.trim() !== '' &&
      matchHeader(next) === null &&
      matchVoiceMarker(next) === undefined &&
      !isChordLine(next) &&
      !hasChords(next)
    if (isLyric) {
      out.push(mergeChordLine(line, next))
      i++
    } else {
      out.push(mergeChordLine(line, ''))
    }
  }
  return out.join('\n')
}

/**
 * Label -> kind. Spanish first: the singer writes in Spanish.
 * Order matters — `prechorus` must beat `chorus`, which contains it.
 */
const KIND_RULES: ReadonlyArray<readonly [RegExp, BlockKind]> = [
  [/\b(pre[\s-]?coro|pre[\s-]?chorus|pre)\b/i, 'prechorus'],
  [/\b(coro|chorus|estribillo|refr[aá]n|refrain)\b/i, 'chorus'],
  [/\b(verso|verse|estrofa)\b/i, 'verse'],
  [/\b(puente|bridge)\b/i, 'bridge'],
  [/\b(intro|introducci[oó]n)\b/i, 'intro'],
  [/\b(final|outro|cierre)\b/i, 'outro'],
  [/\b(tag|repetir|repite|coda|remate)\b/i, 'tag'],
]

export function inferKind(label: string): BlockKind {
  for (const [pattern, kind] of KIND_RULES) {
    if (pattern.test(label)) return kind
  }
  return 'other'
}

/** Case- and accent-insensitive key so "CORO", "Coro" and "Còro" match. */
function labelKey(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Trailing spaces and blank-line runs shouldn't make two blocks differ.
 * Works line by line, not on the joined string, so each line keeps its singer
 * while blank runs collapse around it.
 */
function normaliseLines(lines: VoicedLine[]): VoicedLine[] {
  const out: VoicedLine[] = []
  for (const line of lines) {
    const text = line.text.trimEnd()
    const blank = text.trim() === ''
    // Drop leading blanks and keep at most one blank line in a row.
    if (blank && (out.length === 0 || out[out.length - 1].text === '')) continue
    out.push(blank ? { text: '', singer: null } : { text, singer: line.singer })
  }
  while (out.length > 0 && out[out.length - 1].text === '') out.pop()
  if (out.length > 0) out[0] = { ...out[0], text: out[0].text.trimStart() }
  return out
}

/**
 * Turn pasted lyrics into blocks + flow.
 *
 * Both paste styles work:
 *
 *   - Chorus written once   -> one block, flow follows the written order.
 *   - Chorus written thrice -> still ONE block; each repeat appends the same
 *                              id to the flow. That is the whole point.
 *
 * A repeated label whose text differs is NOT merged and NOT dropped: it
 * becomes its own block and we report a warning.
 */
export function parseLyrics(raw: string): ParseResult {
  const lines = inlineChords(raw).split('\n')

  const blocks: SongBlock[] = []
  const flow: string[] = []
  const warnings: ParseWarning[] = []
  /** labelKey -> blocks sharing that label, in creation order. */
  const byLabel = new Map<string, SongBlock[]>()

  let currentLabel: string | null = null
  /** Who sings the lines being read. Every part starts with the lead. */
  let currentSinger: string | null = null
  let buffer: VoicedLine[] = []
  let nextId = 1

  const flush = () => {
    const lines = normaliseLines(buffer)
    buffer = []
    currentSinger = null
    const lyrics = lines.map((l) => l.text).join('\n')
    const voices = rangesOf(lines)

    // Text before the first [Header], if it's only blank space, is not a block.
    if (currentLabel === null && lyrics === '') return

    const label = currentLabel ?? 'Intro'
    const key = labelKey(label)
    const existing = byLabel.get(key) ?? []

    // An exact re-statement of a block we already have is a repetition.
    const same = existing.find((b) => b.lyrics === lyrics && sameVoices(b.voices, voices))
    if (same) {
      flow.push(same.id)
      return
    }

    // A bare `[Coro]` with no text under it is a reference to the real one.
    if (lyrics === '' && existing.length > 0) {
      flow.push(existing[0].id)
      return
    }

    let finalLabel = label
    if (existing.length > 0) {
      finalLabel = `${label} (${existing.length + 1})`
      warnings.push({
        kind: 'duplicate-label-different-text',
        label,
        createdLabel: finalLabel,
      })
    }

    const block: SongBlock = {
      id: `b${nextId++}`,
      label: finalLabel,
      kind: inferKind(label),
      lyrics,
      ...(voices.length > 0 ? { voices } : {}),
    }
    blocks.push(block)
    byLabel.set(key, [...existing, block])
    flow.push(block.id)
  }

  for (const line of lines) {
    const label = matchHeader(line)
    if (label !== null) {
      flush()
      currentLabel = label
      continue
    }
    const voice = matchVoiceMarker(line)
    if (voice !== undefined) {
      currentSinger = voice
      continue
    }
    buffer.push({ text: line, singer: currentSinger })
  }
  flush()

  return { blocks, flow, warnings }
}

/** Blocks in singing order, ready to paginate. Skips dangling ids. */
export function expandFlow(
  blocks: SongBlock[],
  flow: string[],
): Array<{ block: SongBlock; occurrence: number }> {
  const index = new Map(blocks.map((b) => [b.id, b]))
  const seen = new Map<string, number>()
  const out: Array<{ block: SongBlock; occurrence: number }> = []

  for (const id of flow) {
    const block = index.get(id)
    if (!block) continue
    const occurrence = (seen.get(id) ?? 0) + 1
    seen.set(id, occurrence)
    out.push({ block, occurrence })
  }
  return out
}

/** Rebuild pasteable text from blocks + flow. Used by export and backup. */
export function serialiseSong(blocks: SongBlock[], flow: string[]): string {
  const emitted = new Set<string>()
  return expandFlow(blocks, flow)
    .map(({ block }) => {
      if (emitted.has(block.id)) return `[${block.label}]`
      emitted.add(block.id)
      return `[${block.label}]\n${voicedText(block)}`
    })
    .join('\n\n')
}
