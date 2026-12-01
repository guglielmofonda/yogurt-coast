import { createContext, useEffect, useState } from 'react'

export const CoastInstalled = createContext<boolean | undefined>(undefined)

export function useCoastAvailability(settingsOpen: boolean) {
  const [installed, setInstalled] = useState<boolean>()
  useEffect(() => {
    let request = 0
    const refresh = () => {
      const current = ++request
      void window.yogurt.coast.installed().then(value => {
        if (current === request) setInstalled(value)
      }, () => { if (current === request) setInstalled(undefined) })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { request++; window.removeEventListener('focus', refresh) }
  }, [settingsOpen])
  return installed
}
