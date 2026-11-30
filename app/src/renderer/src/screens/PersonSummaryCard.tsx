import { useEffect, useRef, useState } from 'react'
import type { PeopleDirectory, PersonSummary } from '../../../shared/types'
import { dayLabel, timeOf } from '../../../shared/dates'
import { t } from '../../../shared/i18n'
import { InlineError } from '../components/InlineError'

export function PersonSummaryCard({ id, directory, open }: { id: string; directory: PeopleDirectory; open: (meetingId: string) => void }) {
  const [summary, setSummary] = useState<PersonSummary>()
  const [attempt, setAttempt] = useState(0), retry = useRef(false)
  useEffect(() => {
    let ticket = 0, disposed = false
    const load = async () => {
      const current = ++ticket, force = retry.current
      retry.current = false
      try {
        const value = await window.yogurt.people.summary(id, force)
        if (!disposed && current === ticket) setSummary(value)
      } catch { if (!disposed && current === ticket) setSummary({status:'error'}) }
    }
    const off = window.yogurt.people.onSummary(changed => { if (changed === id) void load() })
    void load()
    return () => { disposed = true; off() }
  }, [id, directory, attempt])

  return <section className="person-summary" data-testid="person-summary" aria-label={t('Summary')}>
    <h2>{t('Summary')}</h2>
    {summary?.status === 'ready' ? <>
      <p className="person-summary-text">{summary.text}</p>
      <p className="person-summary-credit">{t('Written on this device')} · {summary.model} · <time dateTime={new Date(summary.updatedAt).toISOString()}>{dayLabel(summary.updatedAt)} · {timeOf(summary.updatedAt)}</time></p>
      <details><summary>{t('Source meetings')} ({summary.sources.length})</summary>
        <ul>{summary.sources.map(s => <li key={s.id}><button type="button" onClick={() => open(s.id)}>{s.title || t('Untitled meeting')} <small>{dayLabel(s.at)}</small></button></li>)}</ul>
      </details>
    </> : summary?.status === 'error' ? <InlineError testId="person-summary-error" retry={() => { retry.current = true; setAttempt(n => n + 1) }} /> :
      <p className="person-summary-status" role="status">{!summary ? t('Loading…') : summary.status === 'empty' ? t('No meeting content to summarize yet.')
        : summary.status === 'waiting-model' ? t('Waiting for a local model') : t('Writing the summary')}</p>}
  </section>
}
