import { useEffect, useState } from 'react'
import type { MeetingView, PrepMeeting } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { dayLabel } from '../../../shared/dates'
import { searchPersonKey } from '../../../shared/searchPeople'
import { AskBubble, ArrowUpRight } from './Icons'
import { InlineError } from './InlineError'
import { toasts } from './TrashToast'
import './MeetingPrep.css'

export function MeetingPrep({ meeting, hasAgenda, onBrief }: { meeting: MeetingView; hasAgenda: boolean; onBrief: (id: string) => void }) {
  const [history, setHistory] = useState<PrepMeeting[]>()
  const [failed, setFailed] = useState(false), [attempt, retry] = useState(0)
  const [person, setPerson] = useState(''), [expanded, setExpanded] = useState(false)
  const [starting, setStarting] = useState(false)
  const id = meeting.id
  useEffect(() => {
    let request = 0
    const refresh = () => {
      const current = ++request
      void window.yogurt.meetings.history(id).then(result => {
        if (request === current) { setHistory(result); setFailed(false) }
      }, () => { if (request === current) setFailed(true) })
    }
    refresh()
    const off = window.yogurt.meetings.onChange(refresh)
    return () => { request++; off() }
  }, [id, attempt])
  const options = meeting.attendees.filter(p => history?.some(m => m.people.includes(searchPersonKey(p))))
  const selected = options.some(p => searchPersonKey(p) === person) ? person : ''
  const rows = selected ? history?.filter(m => m.people.includes(selected)) : history
  const brief = async () => {
    if (starting) return
    setStarting(true)
    try {
      if (await window.yogurt.conversations.waitsForMeeting()) { toasts.add({ title: t('Available after recording') }); return }
      const chips = [{ kind: 'meeting' as const, id }]
      let cid = await window.yogurt.conversations.current(chips)
      const chat = await window.yogurt.conversations.get(cid)
      const last = chat?.turns.at(-1)
      if (last?.status === 'answering' || last?.status === 'waiting') { onBrief(cid); return }
      if (chat?.draft.trim() || chat?.draftChips.some(c => c.kind !== 'meeting' || c.id !== id)) cid = await window.yogurt.conversations.current(chips, true)
      const made = await window.yogurt.conversations.ask(cid, t('Prep me for this meeting'))
      if (typeof made === 'string') onBrief(made)
      else if (made) toasts.add({ title: t('Available after recording') })
      else throw new Error('Could not open meeting brief')
    } catch { toasts.add({ title: t("Yogurt couldn't answer that.") }) }
    finally { setStarting(false) }
  }
  return <section className="meeting-prep" data-testid="meeting-prep" aria-labelledby="meeting-prep-title">
    <header><h2 id="meeting-prep-title">{t('Meeting prep')}</h2>
      {!failed && history && (history.length > 0 || hasAgenda) && <button type="button" className="workspace-button" disabled={starting} onClick={() => void brief()}><AskBubble size={15} aria-hidden="true" />{t('Prep me for this meeting')}</button>}
    </header>
    {failed ? <InlineError testId="prep-read-error" retry={() => retry(n => n + 1)} /> : !rows ? <p role="status">{t('Loading…')}</p>
      : !rows.length ? <p>{t('No matching past notes yet. You can add agenda points in My notes.')}</p> : <>
        <div className="prep-history-heading"><h3>{t('Previous meetings')} <span>{rows.length}</span></h3>
          {options.length > 1 && <select aria-label={t('People')} value={selected} onChange={e => { setPerson(e.target.value); setExpanded(false) }}>
            <option value="">{t('All attendees')}</option>
            {options.map(p => <option key={searchPersonKey(p)} value={searchPersonKey(p)}>{p.name || p.email}</option>)}
          </select>}
        </div>
        <ul>{(expanded ? rows : rows.slice(0, 3)).map(m => <li key={m.id}>
          <button type="button" className="prep-note" onClick={() => window.yogurt.nav.go(`/note/${m.id}`)}>
            <span className="prep-date">{dayLabel(m.startedAt)}</span><span className="prep-note-copy">
              <strong>{m.title || t('Untitled meeting')}</strong>{m.preview && <span>{m.preview}</span>}
              <small>{m.match === 'title' ? t('Same meeting title') : m.match === 'calendar' ? t('Calendar match') : options.filter(p => m.people.includes(searchPersonKey(p))).map(p => p.name || p.email).join(', ')}</small>
            </span><ArrowUpRight size={14} aria-hidden="true" />
          </button></li>)}</ul>
        {rows.length > 3 && <button type="button" className="prep-show" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? t('Show fewer') : t('Show All')}</button>}
      </>}
  </section>
}
