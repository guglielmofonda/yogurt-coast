import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ruleText, type MeetingRule, type RuleMatch, type RuleAction, type SeriesChoice } from '../../../shared/automations'
import type { Folder } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { Plus } from '../components/Icons'
import './AutomationsPage.css'

type Choices = { series: SeriesChoice[]; titles: string[] }

function RuleForm({ folders, choices, onSave, onCancel }: {
  folders: Folder[]; choices?: Choices; onSave(): void; onCancel(): void
}) {
  const [kind, setKind] = useState<RuleMatch['kind']>(choices?.series.length ? 'series' : 'title')
  const [action, setAction] = useState<RuleAction['kind']>(folders.length ? 'folder' : 'tag')
  const [title, setTitle] = useState(''), [series, setSeries] = useState('')
  const [folder, setFolder] = useState(''), [tag, setTag] = useState('')
  const [saving, setSaving] = useState(false), [error, setError] = useState('')
  const first = useRef<HTMLSelectElement>(null)
  useEffect(() => { first.current?.focus() }, [])
  const selected = choices?.series.find(s => s.key === series)
  const label = kind === 'series' ? selected?.title : ruleText(title)
  const target = action === 'folder' ? folder : ruleText(tag).replace(/^#+/, '').trim()
  const save = async (e: FormEvent) => {
    e.preventDefault()
    if (!label || !target || saving) return
    setSaving(true); setError('')
    try {
      if (await window.yogurt.automations.create({ kind, value: kind === 'series' ? series : title }, label, { kind: action, value: target })) { onSave(); return }
      setError(t('Check the rule and its destination. This rule may already exist.'))
    } catch { setError(t('Could not save this rule. Try again.')) }
    setSaving(false)
  }
  return <form className="automation-form" onSubmit={save} aria-label={t('New rule')}>
    <h2>{t('New rule')}</h2>
    <div className="automation-fields">
      <label>{t('Match by')}<select aria-label={t('Match by')} ref={first} value={kind} onChange={e => setKind(e.target.value as RuleMatch['kind'])}>
        <option value="series">{t('Calendar series')}</option><option value="title">{t('Exact meeting title')}</option>
      </select></label>
      {kind === 'series' ? <label>{t('Calendar series')}<select aria-label={t('Calendar series')} required value={series} onChange={e => setSeries(e.target.value)}>
        <option value="">{!choices ? t('Loading…') : choices.series.length ? t('Choose a series') : t('No recurring series found')}</option>
        {choices?.series.map(s => <option key={s.key} value={s.key}>{s.title}{s.calendar && ' · ' + s.calendar}</option>)}
      </select></label> : <label>{t('Meeting title')}<input aria-label={t('Meeting title')} required maxLength={300} list="automation-titles" value={title} onChange={e => setTitle(e.target.value)} />
        <datalist id="automation-titles">{choices?.titles.map(name => <option key={name} value={name} />)}</datalist></label>}
      <label>{t('Action')}<select aria-label={t('Action')} value={action} onChange={e => setAction(e.target.value as RuleAction['kind'])}>
        <option value="folder" disabled={!folders.length}>{t('Add to folder')}</option><option value="tag">{t('Add tag')}</option>
      </select></label>
      {action === 'folder' ? <label>{t('Folder')}<select aria-label={t('Folder')} required value={folder} onChange={e => setFolder(e.target.value)}>
        <option value="">{t('Choose a folder')}</option>{folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select></label> : <label>{t('Tag')}<input aria-label={t('Tag')} required maxLength={64} value={tag} onChange={e => setTag(e.target.value)} /></label>}
    </div>
    <p>{t('Applies to existing notes and future matches on this device.')}</p>
    {error && <p role="alert">{error}</p>}
    <div className="automation-actions"><button type="button" className="workspace-button" onClick={onCancel} disabled={saving}>{t('Cancel')}</button>
      <button className="workspace-button automation-primary" disabled={saving || !label || !target}>{t('Save rule')}</button></div>
  </form>
}

export function AutomationsPage({ folders }: { folders: Folder[] }) {
  const [rules, setRules] = useState<MeetingRule[]>(), [choices, setChoices] = useState<Choices>()
  const [open, setOpen] = useState(false), [error, setError] = useState(false), [revision, reload] = useState(0)
  const [busy, setBusy] = useState(''), [confirm, setConfirm] = useState('')
  const add = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    let live = true
    setError(false)
    void window.yogurt.automations.list().then(rows => { if (live) setRules(rows) }, () => { if (live) setError(true) })
    return () => { live = false }
  }, [revision, folders])
  useEffect(() => {
    let live = true
    void window.yogurt.automations.choices().then(rows => { if (live) setChoices(rows) }, () => { if (live) setChoices({ series: [], titles: [] }) })
    return () => { live = false }
  }, [revision])
  const close = () => { setOpen(false); requestAnimationFrame(() => add.current?.focus()) }
  const change = async (rule: MeetingRule, remove: boolean) => {
    if (busy) return
    setBusy(rule.id)
    try {
      if (remove) await window.yogurt.automations.remove(rule.id)
      else await window.yogurt.automations.enable(rule.id, !rule.enabled)
      setConfirm(''); reload(n => n + 1)
    } catch { setError(true) }
    finally { setBusy('') }
  }
  return <main className="automation-page"><div className="automation-content">
    <header><h1>{t('Automations')}</h1><button ref={add} type="button" className="workspace-button" disabled={open} onClick={() => setOpen(true)}>
      <Plus size={14} />{t('New rule')}</button></header>
    <p>{t('File recurring meeting notes into folders or add a searchable tag.')}</p>
    {open && <RuleForm choices={choices} folders={folders} onCancel={close} onSave={() => { close(); reload(n => n + 1) }} />}
    {error && <p role="alert">{t('Could not load or update rules.')} <button className="workspace-button" onClick={() => reload(n => n + 1)}>{t('Try again')}</button></p>}
    {!error && !rules && <p role="status">{t('Loading…')}</p>}
    {!open && rules?.length === 0 && <div className="automation-empty">{t('No rules yet. Create one for a meeting you have regularly.')}</div>}
    {!!rules?.length && <ul className="automation-list">{rules.map(rule => <li key={rule.id}>
      <div><strong>{rule.label}</strong><small>{rule.match.kind === 'series' ? t('Calendar series') : t('Exact meeting title')}{' → '}
        {rule.action.kind === 'folder' ? folders.find(f => f.id === rule.action.value)?.name ?? t('Folder') : '#' + rule.action.value}</small></div>
      <label className="automation-toggle"><input type="checkbox" aria-label={t('Enable rule') + ' · ' + rule.label} checked={rule.enabled}
        disabled={!!busy} onChange={() => void change(rule, false)} />{rule.enabled ? t('On') : t('Off')}</label>
      {confirm === rule.id ? <><button className="workspace-button" disabled={!!busy} onClick={() => void change(rule, true)}>{t('Remove rule')}</button>
        <button className="workspace-button" onClick={() => setConfirm('')}>{t('Cancel')}</button></> :
        <button className="workspace-button" onClick={() => setConfirm(rule.id)}>{t('Remove')}</button>}
    </li>)}</ul>}
  </div></main>
}
