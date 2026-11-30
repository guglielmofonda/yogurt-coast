import { afterEach, expect, it, vi } from 'vitest'
import { openStore, type Person, type Store } from '../src/main/store'
import { peopleDirectory } from '../src/main/peopleDirectory'
import { createPersonSummaries } from '../src/main/personSummaries'
import { summaryEvidence, writePersonSummary } from '../src/main/personSummaryEvidence'
import type { Llm } from '../src/main/notes/enhance'

const maya = { name: 'Maya Lane', email: 'maya@example.test' }, ren = { name: 'Ren Lee', email: 'ren@example.test' }
const close: (() => void)[] = []
afterEach(() => { while (close.length) close.pop()!() })
const db = () => { const s = openStore(':memory:'); close.push(() => s.close()); return s }
function meeting(s: Store, title: string, at: number, guests: Person[], state: 'recording' | 'done' = 'done') {
  return s.createMeeting({ title, startedAt: at, endedAt: state === 'done' ? at + 2 : null, attendees: guests, eventId:null, app:null, state }).id
}
function fixture(store: Store) {
  const local = {path:'/local/gemma.gguf',name:'Local Gemma'}
  const model = vi.fn((): typeof local | undefined => local)
  const directory = () => peopleDirectory(store, [], Date.now())
  const chat = vi.fn(async (prompt: string) => {
    const data = JSON.parse(prompt.slice(prompt.lastIndexOf('\n') + 1)) as { meetings: { excerpt: string }[] }
    return data.meetings.map(m => m.excerpt).join(' ')
  })
  const llm: Llm = {contextSize:8192, count: async texts => texts.map(t => Math.ceil(t.length / 4)), chat}
  const service = createPersonSummaries({store, directory:async () => directory(), localModel:model, language:() => '',
    queue:{enqueue: (job, kind) => { expect(kind).toBe('person-summary'); return job(new AbortController().signal) }},
    load: async (_s, path) => { expect(path).toBe(local.path); return llm }, changed:() => {} })
  close.push(service.close)
  const id = (email: string) => directory().people.find(p => p.email === email)!.id
  return {service, model, chat, id, directory}
}
const cache = (s: Store, id: string) => s.db.prepare('SELECT body,sources FROM person_summaries WHERE person_id=?').get(id)

it('updates all linked profiles offscreen after stop, uses prior history and skips unchanged or unrelated meetings', async () => {
  const s=db(), first=meeting(s,'Paper review',10,[maya]), other=meeting(s,'Separate meeting',11,[ren])
  s.setNotes(first,{mine:'Maya chose cobalt.'}); s.setNotes(other,{mine:'Unrelated chartreuse.'})
  const {service, id, chat}=fixture(s)
  await service.flush()
  expect(chat).not.toHaveBeenCalled() // No mass backfill of an existing installation.
  const next=meeting(s,'Print run',20,[maya,ren],'recording')
  s.setNotes(next,{mine:'Friday print run.'})
  await service.flush()
  expect(chat).not.toHaveBeenCalled()
  s.updateMeeting(next,{state:'stopped',endedAt:25})
  await service.flush()
  expect(cache(s,id(maya.email))?.body).toBe('Friday print run. Maya chose cobalt.')
  expect(cache(s,id(ren.email))?.body).toBe('Friday print run. Unrelated chartreuse.')
  s.updateMeeting(next,{state:'done'})
  await service.flush()
  expect(await service.view(id(maya.email))).toMatchObject({status:'ready',model:'Local Gemma',sources:[{id:next},{id:first}]})
  expect(chat).toHaveBeenCalledTimes(2)
})

it('recovers offline work on restart, waits for a delayed transcript, and handles corrections and Trash without a model', async () => {
  const s=db(), first=fixture(s)
  first.model.mockReturnValue(undefined)
  const note=meeting(s,'Review',10,[maya])
  s.updateMeeting(note,{transcriptionPending:true})
  s.addSegments([{meetingId:note,track:'them',speaker:'Maya',startMs:0,endMs:5,text:'Partial.'}])
  await first.service.flush()
  const id=first.id(maya.email)
  expect(await first.service.view(id)).toEqual({status:'empty'})
  s.updateMeeting(note,{transcriptionPending:false})
  expect(await first.service.view(id)).toEqual({status:'waiting-model'})
  first.service.close()
  const second=fixture(s)
  await second.service.flush()
  expect(cache(s,id)?.body).toContain('Maya: Partial.')
  s.setNotes(note,{enhanced:'Proof approved.'})
  await second.service.flush()
  expect(cache(s,id)?.body).toBe('Proof approved.')
  second.model.mockReturnValue(undefined)
  s.db.prepare('UPDATE meetings SET trashed_at=123 WHERE id=?').run(note)
  expect(cache(s,id)).toBeUndefined()
  expect(await second.service.view(id)).toEqual({status:'empty'})
  s.db.prepare('UPDATE meetings SET trashed_at=NULL WHERE id=?').run(note)
  s.updateMeeting(note,{attendees:[ren]})
  second.model.mockReset()
  await second.service.flush()
  expect(await second.service.view(id)).toEqual({status:'empty'})
  expect(await second.service.view(second.id(ren.email))).toMatchObject({status:'ready',text:'Proof approved.'})
})

it('seeds older profiles on first open, discards superseded inference, retries local failures and uses saved OCR as fallback', async () => {
  const s=db(), note=meeting(s,'Screen review',10,[maya])
  s.saveScreenText(note,'screen.png',15,'Proof 19')
  const {service,id,chat}=fixture(s), person=id(maya.email)
  expect(await service.view(person)).toEqual({status:'updating'})
  chat.mockImplementationOnce(async () => { s.setNotes(note,{mine:'Proof 20 replaces 19.'}); return 'Outdated result' })
  await service.flush()
  expect(cache(s,person)).toBeUndefined()
  expect(chat.mock.calls[0][0]).toContain('Text visible on screen: Proof 19')
  chat.mockRejectedValueOnce(Error('Local worker temporarily unavailable'))
  await service.flush()
  expect(await service.view(person)).toEqual({status:'error'})
  expect(await service.view(person,true)).toEqual({status:'updating'})
  await service.flush()
  expect(await service.view(person)).toMatchObject({status:'ready',text:'Proof 20 replaces 19.'})
})

it('fits the local context and credits only the actual source meetings supplied to the model', async () => {
  const s=db()
  for (let i=0;i<11;i++) s.setNotes(meeting(s,'Call '+i,i,[maya]),{mine:'Detail '+i+'x'.repeat(600)})
  const d=peopleDirectory(s,[],Date.now()), ev=summaryEvidence(s,d.people[0],d,'it')
  expect(ev.meetings).toHaveLength(8)
  const tiny: Llm={contextSize:8192,count:async ([p])=>[p.includes('"title":"Call 8"')?9000:450],
    chat: async p => { expect(p).toContain('Write in Italian'); return 'Bozza approvata.' }}
  const result=await writePersonSummary(tiny,ev,new AbortController().signal)
  expect(result?.sources.map(m=>m.title)).toEqual(['Call 10','Call 9'])
  expect(await writePersonSummary(tiny,ev,AbortSignal.abort())).toBeUndefined()
})
