/** The renderer can navigate only within this workspace. */
export const isAppRoute = (route: unknown): route is string => typeof route === 'string' &&
  (['', '/meetings', '/automations', '/people', '/chat', '/trash', '/settings', '/settings/calendar', '/settings/calendars', '/settings/recordings', '/settings/notes-model'].includes(route) || /^\/people\/[a-f0-9]{64}$/.test(route) || /^\/(?:note|chat|folder)\/[\w-]+$/.test(route))
