import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '../../../shared/i18n'
import type { CoastConnection } from '../../../shared/types'

export function CoastSettings() {
  const [status, setStatus] = useState<CoastConnection | 'checking' | 'unknown'>('checking')
  const request = useRef(0)
  const check = useCallback(async () => {
    const current = ++request.current
    setStatus('checking')
    try {
      const result = await window.yogurt.coast.connection()
      if (current === request.current) setStatus(result)
    } catch {
      if (current === request.current) setStatus('unknown')
    }
  }, [])
  useEffect(() => {
    void check()
    window.addEventListener('focus', check)
    return () => { request.current++; window.removeEventListener('focus', check) }
  }, [check])
  const label = {
    checking: t('Loading…'), connected: t('Connected'), missing: t('Not installed'),
    offline: t('Installed, not connected'), unknown: t("Couldn't load this content."),
  }[status]
  return <section aria-labelledby="coast-settings-title" data-testid="coast-settings">
    <h2 id="coast-settings-title" className="settings-section-heading">Coast Local</h2>
    <div className="settings-group">
      <div className="settings-row">
        <div className="settings-row-copy">
          <p className="settings-label">{t('Add shared-screen images to meeting notes.')}</p>
          <ol className="settings-description coast-setup-steps">
            <li><a className="text-action" target="_blank" rel="noreferrer" href="https://coast.app/">{t('Download Coast Local')}</a>. {t('Move the app to Applications and open it.')}</li>
            <li>{t('Allow screen recording when macOS asks.')}</li>
            <li>{t('In Coast Settings, enable Command Line Interface. Keep Coast running during meetings.')}</li>
          </ol>
        </div>
      </div>
      <div className="settings-row">
        <p role="status" data-state={status} className="settings-label settings-row-copy">{label}</p>
        <button className="workspace-button settings-action" disabled={status === 'checking'} onClick={check}>{t('Check now')}</button>
      </div>
    </div>
  </section>
}
