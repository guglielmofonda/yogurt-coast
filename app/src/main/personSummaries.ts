import type { PeopleDirectory, PersonSummary } from '../shared/types'
import type { Llm } from './notes/enhance'
import type { Queue } from './notes/queue'
import { summaryEvidence, writePersonSummary } from './personSummaryEvidence'
import type { Store } from './store'

type SavedSummary = Extract<PersonSummary, { status: 'ready' }>
type LocalModel = { path: string; name: string }

/** The same database is written by recording, transcription, import and MCP. Save the work in the transaction that changed the source. */
function watchSources(store: Store) {
  const db = store.db
  db.exec(`
    CREATE TABLE IF NOT EXISTS person_summaries (person_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
      body TEXT NOT NULL, model TEXT NOT NULL, updated_at INTEGER NOT NULL, sources TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS person_summary_changes (meeting_id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS person_summary_jobs (person_id TEXT PRIMARY KEY);
  `)
  const watch = (name: string, event: string, id: string, when: string) => {
    db.exec(`CREATE TRIGGER IF NOT EXISTS person_summary_${name} AFTER ${event} WHEN ${when} BEGIN
      INSERT INTO person_summary_changes(meeting_id,revision) VALUES(${id},1)
      ON CONFLICT(meeting_id) DO UPDATE SET revision=revision+1; END`)
  }
  const finished = (id: string) => `EXISTS(SELECT 1 FROM meetings WHERE id=${id} AND state IN ('stopped','done') AND trashed_at IS NULL)`
  watch('meeting_insert', 'INSERT ON meetings', 'NEW.id', "NEW.state IN ('stopped','done')")
  watch('meeting_change', 'UPDATE OF state,attendees,own_email,title,event_id,event_title,event_started_at,started_at,keep_attendees,trashed_at,transcription_pending ON meetings',
    'NEW.id', "OLD.state IN ('stopped','done') OR NEW.state IN ('stopped','done')")
  watch('meeting_delete', 'DELETE ON meetings', 'OLD.id', "OLD.state IN ('stopped','done')")
  // Erase derived text as part of trashing or purging a source, including when the model is offline.
  for (const [name, event, when] of [
    ['trash', 'UPDATE OF trashed_at ON meetings', 'NEW.trashed_at IS NOT NULL'],
    ['purge', 'DELETE ON meetings', '1'],
  ]) {
    const people = "SELECT DISTINCT s.person_id FROM person_summaries s, json_each(s.sources) j WHERE json_extract(j.value,'$.id')=OLD.id"
    db.exec(`CREATE TRIGGER IF NOT EXISTS person_summary_${name} AFTER ${event} WHEN ${when} BEGIN
      INSERT INTO person_summary_jobs(person_id) SELECT person_id FROM (${people}) WHERE true ON CONFLICT DO NOTHING;
      DELETE FROM person_summaries WHERE person_id IN (${people}); END`)
  }
  for (const [table, columns] of [['notes','mine,enhanced'], ['segments','text,speaker,hidden,track,start_ms'], ['coast_screen_text','text,captured_at']]) {
    watch(table + '_insert', 'INSERT ON ' + table, 'NEW.meeting_id', finished('NEW.meeting_id'))
    watch(table + '_update', 'UPDATE OF ' + columns + ' ON ' + table, 'NEW.meeting_id', finished('NEW.meeting_id'))
    watch(table + '_delete', 'DELETE ON ' + table, 'OLD.meeting_id', finished('OLD.meeting_id'))
  }
}

export function createPersonSummaries(o: {
  store: Store; queue: Pick<Queue,'enqueue'>; directory: () => Promise<PeopleDirectory>
  localModel: () => LocalModel | undefined; load: (signal: AbortSignal, path: string) => Promise<Llm>
  language: () => string; changed: (id: string) => void
}) {
  const { store } = o, db = store.db
  watchSources(store)
  const changes = db.prepare('SELECT meeting_id,revision FROM person_summary_changes')
  const forgetChange = db.prepare('DELETE FROM person_summary_changes WHERE meeting_id=? AND revision=?')
  const jobs = db.prepare('SELECT person_id FROM person_summary_jobs ORDER BY rowid')
  const add = db.prepare('INSERT OR IGNORE INTO person_summary_jobs(person_id) VALUES(?)')
  const done = db.prepare('DELETE FROM person_summary_jobs WHERE person_id=?')
  const cached = db.prepare('SELECT * FROM person_summaries WHERE person_id=?')
  const forget = db.prepare('DELETE FROM person_summaries WHERE person_id=?')
  const save = db.prepare('INSERT OR REPLACE INTO person_summaries(person_id,fingerprint,body,model,updated_at,sources) VALUES(?,?,?,?,?,?)')
  const retryAfter = new Map<string, number>()
  let timer: ReturnType<typeof setTimeout> | undefined, running: Promise<void> | undefined, again = false, closed = false
  function wake() {
    if (closed || timer) return
    if (running) { again = true; return }
    timer = setTimeout(() => { timer = undefined; void flush().catch(() => {}) }, 900)
    timer.unref()
  }

  function evidenceFor(id: string, directory: PeopleDirectory) {
    const person = directory.people.find(p => p.id === id)
    return person && summaryEvidence(store, person, directory, o.language())
  }

  async function generate(id: string, signal: AbortSignal) {
    const directory = await o.directory()
    if (closed || signal.aborted) return
    const evidence = evidenceFor(id, directory)
    if (!evidence?.meetings.length) {
      if (!directory.calendarIncomplete) { forget.run(id); done.run(id) }
      return
    }
    if (cached.get(id)?.fingerprint === evidence.fingerprint) { done.run(id); return }
    const local = o.localModel()
    if (!local) return
    const llm = await o.load(signal, local.path)
    if (closed || signal.aborted) return
    const result = await writePersonSummary(llm, evidence, signal)
    if (!result || closed || signal.aborted) return
    // A recording, attendee edit, calendar change or Trash can supersede the evidence while the model is writing.
    const latest = await o.directory()
    if (closed || signal.aborted) return
    if (o.localModel()?.path !== local.path || evidenceFor(id, latest)?.fingerprint !== evidence.fingerprint) { wake(); return }
    store.writeAtomically(() => {
      save.run(id, evidence.fingerprint, result.text, local.name, Date.now(), JSON.stringify(result.sources))
      done.run(id)
    })
  }

  async function sweep() {
    const dirty = changes.all()
    if (dirty.length) {
      const directory = await o.directory()
      if (closed) return
      const touched = new Set(dirty.map(row => 'note:' + row.meeting_id))
      const affected = new Set(directory.people.filter(p => p.previous.some(m => touched.has(m.key))).map(p => p.id))
      // Include former attendees so removing a source also drops or rewrites their saved summary.
      for (const row of db.prepare(`SELECT DISTINCT s.person_id FROM person_summaries s, json_each(s.sources) source
        JOIN person_summary_changes c ON c.meeting_id=json_extract(source.value,'$.id')`).all()) affected.add(String(row.person_id))
      store.writeAtomically(() => {
        for (const id of affected) {
          const saved = cached.get(id)
          if (saved && saved.fingerprint !== evidenceFor(id, directory)?.fingerprint) forget.run(id)
          add.run(id)
        }
        if (!directory.calendarIncomplete) for (const row of dirty) forgetChange.run(row.meeting_id, row.revision)
      })
      for (const id of affected) o.changed(id)
    }
    if (!o.localModel()) return
    for (const row of jobs.all()) {
      if (closed) return
      const id = String(row.person_id)
      if ((retryAfter.get(id) ?? 0) > Date.now()) continue
      try {
        await o.queue.enqueue(signal => generate(id, signal), 'person-summary')
        retryAfter.delete(id)
      } catch {
        // Keep the durable job. Avoid a tight retry loop if a local model fails to load or generate.
        retryAfter.set(id, Date.now() + 60_000)
      }
      if (!closed) o.changed(id)
    }
  }

  function flush(): Promise<void> {
    if (closed) return Promise.resolve()
    if (!running) running = sweep().finally(() => {
      running = undefined
      if (again) { again = false; wake() }
    })
    return running
  }

  async function view(id: string, retry = false): Promise<PersonSummary> {
    const directory = await o.directory(), evidence = evidenceFor(id, directory)
    if (!evidence?.meetings.length) return { status: directory.calendarIncomplete ? 'error' : 'empty' }
    const row = cached.get(id)
    if (row?.fingerprint === evidence.fingerprint) {
      return { status: 'ready', text: String(row.body), model: String(row.model), updatedAt: Number(row.updated_at),
        sources: JSON.parse(String(row.sources)) as SavedSummary['sources'] }
    }
    if (retry) retryAfter.delete(id)
    const inserted = add.run(id).changes
    if (inserted || retry) wake()
    if (!o.localModel()) return { status: 'waiting-model' }
    return { status: (retryAfter.get(id) ?? 0) > Date.now() ? 'error' : 'updating' }
  }

  // Cheap when idle. Recovers writes made by other clients, after a crash, or while a model was unavailable.
  const interval = setInterval(wake, 30_000)
  interval.unref()
  wake()
  return { view, wake, flush, close() { closed = true; clearTimeout(timer); clearInterval(interval) } }
}
