export type RuleMatch = { kind: 'series' | 'title'; value: string }
export type RuleAction = { kind: 'folder' | 'tag'; value: string }
export type MeetingRule = { id: string; match: RuleMatch; label: string; action: RuleAction; enabled: boolean }
export type SeriesChoice = { key: string; title: string; calendar: string }
export const ruleText = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ')
export const titleKey = (value: string) => ruleText(value).toLowerCase()
