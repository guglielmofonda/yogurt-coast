import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { ruleText, titleKey, type MeetingRule, type RuleAction, type RuleMatch, type SeriesChoice } from '../shared/automations'
import { isId } from './ipcArgs'

const matches = `m.trashed_at IS NULL AND r.enabled = 1 AND
  ((r.kind = 'series' AND m.event_series_key = r.match_key) OR
   (r.kind = 'title' AND (automation_title(m.title) = r.match_key OR automation_title(m.event_title) = r.match_key)))`

// Temporary triggers also cover recording, calendar relinking, import and MCP writes on this connection.
// A receipt makes each action run once, so removing a meeting from a folder is respected.
export class MeetingAutomations {
  changed?: () => void
  private pending = false

  constructor(private db: DatabaseSync) {
    if (!db.prepare('PRAGMA table_info(meetings)').all().some(c => c.name === 'event_series_key')) db.exec('ALTER TABLE meetings ADD COLUMN event_series_key TEXT')
    db.function('automation_title', { deterministic: true }, value => typeof value === 'string' ? titleKey(value) : '')
    db.function('automation_changed', () => {
      if (this.changed && !this.pending) {
        this.pending = true
        queueMicrotask(() => { this.pending = false; this.changed?.() })
      }
      return 0
    })
    const run = (scope: string) => `INSERT OR IGNORE INTO automation_receipts(rule_id, meeting_id)
      SELECT r.id, m.id FROM automation_rules r JOIN meetings m ON ${matches} WHERE ${scope};`
    db.exec(`
      CREATE TABLE IF NOT EXISTS automation_rules (
        id TEXT PRIMARY KEY, kind TEXT NOT NULL, match_key TEXT NOT NULL, label TEXT NOT NULL,
        folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE, tag TEXT, enabled INTEGER NOT NULL DEFAULT 1,
        CHECK ((folder_id IS NULL) != (tag IS NULL)));
      CREATE TABLE IF NOT EXISTS automation_receipts (
        rule_id TEXT NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, PRIMARY KEY(rule_id,meeting_id));
      CREATE TABLE IF NOT EXISTS meeting_tags (
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, tag TEXT NOT NULL COLLATE NOCASE,
        PRIMARY KEY(meeting_id,tag));
      CREATE INDEX IF NOT EXISTS meetings_series ON meetings(event_series_key);
      CREATE TEMP TRIGGER file_automated_meeting AFTER INSERT ON automation_receipts BEGIN
        INSERT OR IGNORE INTO folder_meetings(folder_id,meeting_id,added_at)
          SELECT folder_id, NEW.meeting_id, CAST(unixepoch('subsec')*1000 AS INTEGER) FROM automation_rules WHERE id=NEW.rule_id AND folder_id IS NOT NULL;
        INSERT OR IGNORE INTO meeting_tags(meeting_id,tag)
          SELECT NEW.meeting_id, tag FROM automation_rules WHERE id=NEW.rule_id AND tag IS NOT NULL;
        SELECT automation_changed();
      END;
      CREATE TEMP TRIGGER automate_new_note AFTER INSERT ON meetings BEGIN ${run('m.id=NEW.id')} END;
      CREATE TEMP TRIGGER automate_changed_note AFTER UPDATE OF title,event_title,event_series_key,trashed_at ON meetings
        WHEN OLD.title IS NOT NEW.title OR OLD.event_title IS NOT NEW.event_title OR OLD.event_series_key IS NOT NEW.event_series_key
          OR OLD.trashed_at IS NOT NEW.trashed_at BEGIN ${run('m.id=NEW.id')} END;
      CREATE TEMP TRIGGER automate_new_rule AFTER INSERT ON automation_rules BEGIN ${run('r.id=NEW.id')} END;
      CREATE TEMP TRIGGER automate_enabled_rule AFTER UPDATE OF enabled ON automation_rules WHEN NEW.enabled=1 BEGIN ${run('r.id=NEW.id')} END;
    `)
  }

  list(): MeetingRule[] {
    return this.db.prepare('SELECT * FROM automation_rules ORDER BY rowid').all().map(r => ({
      id: String(r.id), match: { kind: r.kind as RuleMatch['kind'], value: String(r.match_key) },
      label: String(r.label), enabled: r.enabled === 1,
      action: r.folder_id ? { kind: 'folder', value: String(r.folder_id) } : { kind: 'tag', value: String(r.tag) },
    }))
  }

  series(): SeriesChoice[] {
    return this.db.prepare(`SELECT event_series_key, COALESCE(event_title,title) AS title, event_calendar_name, MAX(started_at) AS latest
      FROM meetings WHERE event_series_key IS NOT NULL AND trashed_at IS NULL GROUP BY event_series_key
      ORDER BY title COLLATE NOCASE`).all().map(r => ({ key: String(r.event_series_key), title: String(r.title), calendar: String(r.event_calendar_name ?? '') }))
  }

  titles(): string[] {
    return this.db.prepare(`SELECT title FROM meetings WHERE trashed_at IS NULL AND trim(title) != ''
      GROUP BY automation_title(title) ORDER BY count(*) DESC, max(started_at) DESC LIMIT 120`).all().map(r => String(r.title))
  }

  create(match: RuleMatch, label: string, action: RuleAction) {
    if (!match || !action || typeof match.value !== 'string' || typeof label !== 'string' || typeof action.value !== 'string') return false
    const name = ruleText(label), key = match.kind === 'title' ? titleKey(match.value) : match.value
    if (!name || name.length > 300 || !key || key.length > 300 ||
      (match.kind !== 'title' && (match.kind !== 'series' || !/^[a-f0-9]{64}$/.test(key)))) return false
    const value = ruleText(action.value)
    if (action.kind === 'folder' ? !isId(value) || !this.db.prepare('SELECT 1 FROM folders WHERE id=?').get(value)
      : action.kind !== 'tag' || !value || value.length > 64 || value.startsWith('#')) return false
    const folder = action.kind === 'folder' ? value : null, tag = action.kind === 'tag' ? value : null
    if (this.db.prepare('SELECT 1 FROM automation_rules WHERE kind=? AND match_key=? AND folder_id IS ? AND tag IS ? COLLATE NOCASE')
      .get(match.kind, key, folder, tag)) return false
    this.db.prepare('INSERT INTO automation_rules(id,kind,match_key,label,folder_id,tag) VALUES(?,?,?,?,?,?)')
      .run(randomUUID(), match.kind, key, match.kind === 'title' ? ruleText(match.value) : name, folder, tag)
    return true
  }

  enable(id: string, on: boolean) { this.db.prepare('UPDATE automation_rules SET enabled=? WHERE id=? AND enabled!=?').run(+on, id, +on) }
  remove(id: string) { this.db.prepare('DELETE FROM automation_rules WHERE id=?').run(id) }
  tags(id: string): string[] { return this.db.prepare('SELECT tag FROM meeting_tags WHERE meeting_id=? ORDER BY tag COLLATE NOCASE').all(id).map(r => String(r.tag)) }
}
