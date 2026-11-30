import { describe, expect, it } from 'vitest'
import { matchSummaryImages } from '../src/main/summaryImages'

const chart = { file: 'chart.png', text: 'Enrollment goal: 2500. Current enrollment pace: 1740.' }
const venue = { file: 'venue.png', text: 'Gallery walkthrough. 38 guests are confirmed. Venue capacity 60.' }

describe('inline screenshot references', () => {
  it('matches figures across formatting and thousands separators without citing a similar chart with different numbers', () => {
    const line = 'The enrollment goal is 2,500 and the projected pace is 1,740.'
    const md = '## Review\n- **Enrollment**\n  - ' + line.replace('2,500', '**2,500**') + '\n- Confirm **38** guests with a venue capacity of 60.'
    const refs = matchSummaryImages(md, [{ file: 'old.png', text: chart.text.replace('1740', '1625') }, chart, venue])
    expect(refs).toEqual([
      { paragraph: line, file: chart.file },
      { paragraph: 'Confirm 38 guests with a venue capacity of 60.', file: venue.file },
    ])
    expect(matchSummaryImages(md, [{ ...chart, text: chart.text.replace('1740', '1625') }])).toEqual([])
  })

  it('requires on-screen evidence together and ignores incidental words, lone numbers, and unsupported dates', () => {
    const slide = { file: 'slide.png', text: 'Agenda 10 May. Work on the copper prototype. ' + 'filler '.repeat(60) + 'Review museum catalog.' }
    expect(matchSummaryImages('- Copper museum prototype catalog\n- The copper prototype is ready on May 24\n- See 10\n- Review update', [slide])).toEqual([])
    expect(matchSummaryImages('## The copper prototype\n- Copper prototype', [slide])).toEqual([{ paragraph: 'Copper prototype', file: slide.file }])
  })

  it('keeps the most specific point for a repeated slide and handles Unicode and empty sources', () => {
    const slide = { file: 'blue.png', text: 'Présenter le prototype bleu au musée' }
    const line = 'Présenter le prototype bleu au musée'
    expect(matchSummaryImages('- Prototype bleu\n- ' + line + '\n- ' + line, [slide])).toEqual([{ paragraph: line, file: slide.file }])
    expect(matchSummaryImages(line, [])).toEqual([])
    expect(matchSummaryImages('', [slide])).toEqual([])
  })
})
