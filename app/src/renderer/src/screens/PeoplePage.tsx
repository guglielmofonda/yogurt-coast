import { useEffect, useRef, useState } from 'react'
import type { PeopleDirectory, PersonMeeting, PersonRecord } from '../../../shared/types'
import { dayLabel, timeOf } from '../../../shared/dates'
import { t } from '../../../shared/i18n'
import { initials } from '../../../shared/people'
import { CalendarDays, ChevronLeft, ChevronRight, MeetingFile, Search, UsersRound } from '../components/Icons'
import { InlineError } from '../components/InlineError'
import { toasts } from '../components/TrashToast'
import { PersonSummaryCard } from './PersonSummaryCard'
import './PeoplePage.css'

const searchable = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()

export function PeoplePage({ personId, go, open }: { personId?: string; go: (route: string) => void; open: (id: string) => void }) {
  const [data, setData] = useState<PeopleDirectory>(), [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0), [query, setQuery] = useState(''), [limit, setLimit] = useState(50)
  const [previousLimit, setPreviousLimit] = useState(20), [opening, setOpening] = useState<string>()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    let seq = 0, disposed = false, timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const ticket = ++seq
      try {
        const next = await window.yogurt.people.list()
        if (!disposed && seq === ticket) { setData(next); setError(false) }
      } catch { if (!disposed && seq === ticket) setError(true) }
    }
    const refresh = () => { ++seq; clearTimeout(timer); timer = setTimeout(load, 100) }
    void load()
    const offNotes = window.yogurt.meetings.onChange(refresh)
    const offCalendar = window.yogurt.calendar.onChange(() => { setData(undefined); refresh() })
    const interval = setInterval(() => { if (!document.hidden) refresh() }, 60_000)
    return () => { disposed = true; offNotes(); offCalendar(); clearTimeout(timer); clearInterval(interval) }
  }, [attempt])
  useEffect(() => { setPreviousLimit(20); heading.current?.focus({ preventScroll:true }) }, [personId])
  const retry = () => setAttempt(n => n + 1)
  const person = data?.people.find(p => p.id === personId)
  const words = searchable(query.trim()).split(/\s+/).filter(Boolean)
  const matches = data?.people.filter(p => words.every(word => searchable(p.name + ' ' + (p.email ?? '')).includes(word))) ?? []
  const openMeeting = async (m: PersonMeeting) => {
    if (m.noteId) { open(m.noteId); return }
    if (!m.eventId || opening) return
    setOpening(m.eventId)
    try {
      const result = await window.yogurt.meetings.prepare(m.eventId, m.at)
      if ('error' in result) { retry(); throw Error('Calendar event could not be opened') }
      open(result.id)
    } catch { toasts.add({ title: t("Yogurt couldn't start the notes. Try again in a moment.") }) }
    finally { setOpening(undefined) }
  }
  const historyRow = (key: string, match?: 'attendee' | 'calendar' | 'title') => {
    const m = data!.meetings[key], Icon = match ? MeetingFile : CalendarDays
    return <li key={key}><button className="people-row" type="button" disabled={!!opening && !m.noteId} onClick={() => void openMeeting(m)}>
      <Icon size={17} aria-hidden="true" />
      <span className="people-copy"><strong>{m.title || t('Untitled meeting')}</strong>
        {m.preview && <small>{m.preview}</small>}
        {match === 'title' && <small>{t('Same meeting title')}</small>}
        {match === 'calendar' && <small>{t('Calendar match')}</small>}
      </span>
      <time dateTime={new Date(m.at).toISOString()}>{dayLabel(m.at)}{!match && ` · ${timeOf(m.at)}`}</time>
      <ChevronRight size={14} aria-hidden="true" className="rtl:-scale-x-100" />
    </button></li>
  }
  const contact = (p: PersonRecord) => {
    const next = data!.meetings[p.upcoming[0]], latest = data!.meetings[p.previous[0]?.key]
    return <li key={p.id}><button className="people-row" type="button" onClick={() => go(`/people/${p.id}`)}>
      <span className="person-initials" aria-hidden="true">{initials(p.name || p.email || '')}</span>
      <span className="people-copy"><strong>{p.name || p.email}</strong>{p.email && p.name !== p.email && <small>{p.email}</small>}</span>
      <span className="people-meta">{next ? <span><CalendarDays size={13} aria-hidden="true" /> {dayLabel(next.at)} · {timeOf(next.at)}</span> : latest && <span>{dayLabel(latest.at)}</span>}
        {p.previous.length > 0 && <small>{t('{count} meetings', {count:p.previous.length})}</small>}</span>
      <ChevronRight size={14} aria-hidden="true" className="rtl:-scale-x-100" />
    </button></li>
  }
  return <main className="people-page" data-testid="people-page" key={personId || 'directory'}>
    <div className="people-content">
      {personId && <button type="button" className="people-back" onClick={() => go('/people')}><ChevronLeft size={15} className="rtl:-scale-x-100" aria-hidden="true" />{t('People')}</button>}
      <header className="people-header">
        {person && <span className="person-initials people-portrait" aria-hidden="true">{initials(person.name || person.email || '')}</span>}
        <div><h1 ref={heading} tabIndex={-1}>{person?.name || person?.email || t('People')}</h1>{person?.email && <p>{person.email}</p>}</div>
      </header>
      {(error || data?.calendarIncomplete) && <InlineError testId="people-read-error" retry={retry}>{error ? undefined : t("Yogurt couldn't read your calendars.")}</InlineError>}
      {!data ? !error && <p className="people-empty" role="status">{t('Loading…')}</p> : personId ? !person ? <p className="people-empty">{t('No matches')}</p> : <>
        <PersonSummaryCard key={person.id} id={person.id} directory={data} open={open} />
        {person.upcoming.length > 0 && <section><h2>{t('Coming up')}</h2><ul>{person.upcoming.map(key => historyRow(key))}</ul></section>}
        {person.previous.length > 0 && <section><h2>{t('Previous meetings')} <span>{person.previous.length}</span></h2>
          <ul>{person.previous.slice(0,previousLimit).map(({key,match}) => historyRow(key,match))}</ul>
          {person.previous.length > previousLimit && <button className="people-more" onClick={() => setPreviousLimit(person.previous.length)}>{t('Show All')}</button>}
        </section>}
      </> : data.people.length === 0 ? <div className="people-empty"><UsersRound size={24} aria-hidden="true" /><h2>{t('No people yet')}</h2>
        <p>{t('People appear here when you add attendees to a note or select a calendar with invitees.')}</p>
        <button className="workspace-button" onClick={() => go('/settings/calendars')}>{t('Calendars')}</button></div> : <>
        <label className="people-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label={t('Search people')} placeholder={t('Search people')} value={query}
          onChange={e => { setQuery(e.target.value); setLimit(50) }} /></label>
        {matches.length ? <><ul aria-label={t('People')}>{matches.slice(0,limit).map(contact)}</ul>
          {limit < matches.length && <button className="people-more" onClick={() => setLimit(n => n + 50)}>{t('{count} more results', { count: Math.min(50, matches.length - limit) })}</button>}</>
          : <p className="people-empty" role="status">{t('No matches')}</p>}
      </>}
    </div>
  </main>
}
