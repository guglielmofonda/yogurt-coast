import { useEffect, useRef, useState } from 'react'
import type { CoastPreviewSize, CoastView } from '../../../shared/types'
import { t } from '../../../shared/i18n'
import { InlineError } from './InlineError'
import { Modal, ModalClose } from './Modal'
import './CoastScreenshots.css'

function issueMessage(issue: CoastView['issue']) {
  switch (issue) {
    case 'review': return t('Coast could not verify some earlier screenshots. Those attachments are still here.')
    case 'frames': return t("Coast couldn't provide frames for this recording.")
    case 'image': return t('This screenshot could not be read.')
    case 'selection': return t("The local model couldn't finish selecting screenshots.")
    case 'ocr': return t('Screenshots are saved. Text recognition is incomplete.')
    default: return t('Screenshot selection is incomplete.')
  }
}

const captureTime = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })
const capturedAt = (file: string) => Number(file.split('-')[0])
export const screenshotTime = (file: string) => captureTime.format(capturedAt(file))

function ScreenshotTile({ id, file, onOpen }: { id: string; file: string; onOpen(file: string): void }) {
  const button = useRef<HTMLButtonElement>(null)
  const [preview, setPreview] = useState<string | null>()
  const at = capturedAt(file)
  const time = screenshotTime(file)

  useEffect(() => {
    const tile = button.current
    if (!tile) return
    let current = true
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      observer.disconnect()
      void window.yogurt.coast.image(id, file, 'thumbnail').then(
        url => { if (current) setPreview(url) },
        () => { if (current) setPreview(null) },
      )
    }, { rootMargin: '160px 0px' })
    observer.observe(tile)
    return () => { current = false; observer.disconnect() }
  }, [id, file])

  return <li>
    <button type="button" className="coast-tile" ref={button} data-captured-at={at}
      aria-label={t('Enlarge screenshot') + ' · ' + time} onClick={() => onOpen(file)}>
      <span className="coast-tile-frame">
        {preview && <img src={preview} alt={t('Screenshot') + ' · ' + time} />}
        {preview === null && <span>{t('This screenshot could not be read.')}</span>}
      </span>
      <time dateTime={new Date(at).toISOString()}>{time}</time>
    </button>
  </li>
}

function useScreenshotImage(id: string, file: string, size?: CoastPreviewSize) {
  const [url, setUrl] = useState<string | null>()
  useEffect(() => {
    let current = true
    void window.yogurt.coast.image(id, file, size).then(
      image => { if (current) setUrl(image) },
      () => { if (current) setUrl(null) },
    )
    return () => { current = false }
  }, [id, file, size])
  return url
}

export function ScreenshotPreview({ id, file }: { id: string; file: string }) {
  const url = useScreenshotImage(id, file, 'preview')
  return <>
    {url ? <img src={url} alt={t('Screenshot')} /> :
      <p role="status">{url === null ? t('This screenshot could not be read.') : t('Loading…')}</p>}
    <time dateTime={new Date(capturedAt(file)).toISOString()}>{screenshotTime(file)}</time>
  </>
}

export function ScreenshotViewer({ id, file, onClose }: { id: string; file: string; onClose(): void }) {
  const url = useScreenshotImage(id, file)
  const label = t('Screenshot') + ' · ' + screenshotTime(file)
  return <Modal title={label} onCancel={onClose} testId="coast-full-image">
    <div className="coast-viewer">
      {url ? <img className="coast-full-image" src={url} alt={label} /> :
        <p role="status">{url === null ? t('This screenshot could not be read.') : t('Loading…')}</p>}
    </div>
    <div className="modal-actions"><ModalClose data-dialog-cancel className="workspace-button">{t('Close')}</ModalClose></div>
  </Modal>
}

export function CoastScreenshots({ id, active, target }: { id: string; active: boolean; target?: { screenCapturedAt?: number; seq: number } }) {
  const [view, setView] = useState<CoastView | null>()
  const [readFailed, setReadFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const appliedTarget = useRef<number | undefined>(undefined)
  const grid = useRef<HTMLOListElement>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const files = view?.files ?? []
  useEffect(() => {
    if (!active) return
    let current = true, request = 0
    const refresh = () => {
      const n = ++request
      void window.yogurt.coast.get(id).then(v => {
        if (current && n === request) { setView(v); setReadFailed(false) }
      }, () => { if (current && n === request) setReadFailed(true) })
    }
    const off = window.yogurt.coast.onChange(changed => { if (changed === id) refresh() })
    refresh()
    return () => { current = false; off() }
  }, [id, active, attempt])
  useEffect(() => {
    if (!active || !view || target?.screenCapturedAt == null || appliedTarget.current === target.seq) return
    const tile = grid.current?.querySelector<HTMLButtonElement>(`button[data-captured-at="${target.screenCapturedAt}"]`)
    if (tile) {
      tile.scrollIntoView({ block: 'nearest' })
      tile.focus({ preventScroll: true })
      appliedTarget.current = target.seq
    }
  }, [active, view, target])

  return <section className="coast-screenshots" aria-label={t('Coast screenshots')} data-testid="coast-screenshots">
    {readFailed && <InlineError testId="coast-read-error" retry={() => setAttempt(n => n + 1)} />}
    {!readFailed && view === undefined && <p role="status">{t('Loading…')}</p>}
    {!readFailed && view === null && <p>{t('No screenshots were saved for this meeting.')}</p>}
    {view?.status === 'working' && <p role="status">{t('Selecting screenshots on this Mac…')}</p>}
    {(view?.status === 'error' || view?.status === 'retry') && <div role="status">
      <p>{issueMessage(view.issue)}</p>
      <button className="workspace-button" onClick={() => void (view.issue === 'review' ? window.yogurt.coast.review(id) : window.yogurt.coast.retry(id))}>{t('Try again')}</button>
    </div>}
    {view?.status === 'done' && !files.length && <p>{t('No shared content was selected for this meeting.')}</p>}
    {view && view.status !== 'working' && <div className="coast-review-actions">
      {!!view.reviewable && view.status === 'done' && <button className="workspace-button" onClick={() => void window.yogurt.coast.review(id)}>{t('Review earlier screenshots')}</button>}
      {view.canUndoReview && <button className="workspace-button" onClick={() => void window.yogurt.coast.undoReview(id)}>{t('Restore earlier selection')}</button>}
    </div>}
    {files.length > 0 && <ol className="coast-grid" ref={grid}>
      {files.map(file => <ScreenshotTile key={file} id={id} file={file} onOpen={setExpanded} />)}
    </ol>}
    {active && expanded && files.includes(expanded) &&
      <ScreenshotViewer key={expanded} id={id} file={expanded} onClose={() => setExpanded(null)} />}
  </section>
}
