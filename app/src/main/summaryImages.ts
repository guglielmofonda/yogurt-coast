import { citationStopWords } from '../shared/citations'
import { mdToDoc, type PMNode } from '../shared/markdown'
import type { SummaryImageRef } from '../shared/types'

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
const numeric = (word: string) => /^\p{N}/u.test(word)

function words(text: string): string[] {
  const normalized = text.replace(/(?<=\d)[,\u202f\u2009](?=\d{3}(?:\D|$))/gu, '').normalize('NFKC').toLowerCase()
  const result: string[] = []
  for (const { segment, isWordLike } of segmenter.segment(normalized)) {
    if (!isWordLike || citationStopWords.has(segment)) continue
    if (segment.length < 2 && !numeric(segment) && !/\p{Script=Han}/u.test(segment)) continue
    result.push(/^[a-z]{3,}s$/.test(segment) && !/(ss|us|is)$/.test(segment) ? segment.slice(0, -1) : segment)
  }
  return result
}

const pairs = (tokens: string[]) => tokens.slice(1).map((word, i) => tokens[i] + ' ' + word)

function passages(text: string) {
  const tokens = words(text)
  const result = []
  // Slide titles, chart legends and axis labels often span several OCR lines.
  for (let i = 0; i < tokens.length; i += 24) {
    const window = tokens.slice(i, i + 48)
    result.push({ terms: new Set(window), pairs: new Set(pairs(window)) })
    if (i + 48 >= tokens.length) break
  }
  return result
}

function paragraphs(node: PMNode): string[] {
  if (node.type === 'paragraph') return [(node.content ?? []).map(part => part.text ?? '').join('')]
  return (node.content ?? []).flatMap(paragraphs)
}

/** Match saved note paragraphs to nearby words on a single attached screenshot. */
export function matchSummaryImages(markdown: string, screens: { file: string; text: string }[]): SummaryImageRef[] {
  if (!screens.length || !markdown.trim()) return []
  const sources = screens.map(screen => ({ file: screen.file, passages: passages(screen.text) }))
  const frequency = new Map<string, number>()
  for (const source of sources) {
    const terms = new Set(source.passages.flatMap(passage => [...passage.terms]))
    for (const term of terms) frequency.set(term, (frequency.get(term) ?? 0) + 1)
  }
  const byFile = new Map<string, { paragraph: string; score: number }>()
  for (const paragraph of new Set(paragraphs(mdToDoc(markdown)))) {
    const tokens = words(paragraph)
    const terms = [...new Set(tokens)]
    if (terms.length < 2) continue
    const numbers = terms.filter(numeric)
    const phrases = [...new Set(pairs(tokens))]
    let best = 0, file = ''
    for (const source of sources) {
      for (const passage of source.passages) {
        if (!numbers.every(word => passage.terms.has(word))) continue
        const shared = terms.filter(word => passage.terms.has(word))
        if (shared.length < 2 || shared.every(numeric)) continue
        const coverage = shared.length / terms.length
        const phraseCount = phrases.filter(pair => passage.pairs.has(pair)).length
        const distinct = shared.some(word => (frequency.get(word) ?? 0) <= Math.max(2, sources.length * .6))
        // Two substantial figures plus a label identify a chart even when the note paraphrases the rest.
        const chart = numbers.filter(word => word.length >= 2).length >= 2
        const shortPhrase = terms.length <= 3 && shared.length === terms.length && phraseCount > 0
        const quoted = terms.length >= 4 && phrases.length === phraseCount && coverage === 1
        const overlap = shared.length >= 3 && coverage >= .45 && (phraseCount > 0 || shared.length >= 4)
        if (!chart && !quoted && !(distinct && (shortPhrase || overlap))) continue
        const weight = shared.reduce((sum, word) => sum + 1 + Math.log((sources.length + 1) / ((frequency.get(word) ?? 0) + 1)), 0)
        const score = weight * (.5 + coverage) + phraseCount * 2 + (chart ? 3 : 0)
        if (score > best) { best = score; file = source.file }
      }
    }
    // A slide supporting several points belongs next to its strongest match.
    if (file && best > (byFile.get(file)?.score ?? 0)) byFile.set(file, { paragraph, score: best })
  }
  return Array.from(byFile, ([file, match]) => ({ file, paragraph: match.paragraph }))
}
