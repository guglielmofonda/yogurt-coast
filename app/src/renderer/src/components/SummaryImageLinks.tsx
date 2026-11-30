import { useEffect, useState } from 'react'
import type { Editor } from '@tiptap/core'
import { ReactRenderer } from '@tiptap/react'
import { Tooltip } from '@base-ui/react/tooltip'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { t } from '../../../shared/i18n'
import type { SummaryImageRef } from '../../../shared/types'
import { useLanguage } from '../i18n'
import { ScreenshotPreview, ScreenshotViewer, screenshotTime } from './CoastScreenshots'

const key = new PluginKey<DecorationSet>('summaryImageLinks')

function ImageLink({ file, handle, onOpen }: { file: string; handle: Tooltip.Handle<string>; onOpen(file: string): void }) {
  return <Tooltip.Trigger type="button" handle={handle} payload={file} delay={180} closeDelay={100}
    className="summary-image-link" aria-haspopup="dialog"
    aria-label={t('Image') + ' · ' + t('Open screenshot') + ' · ' + screenshotTime(file)}
    onClick={event => {
      event.currentTarget.focus({ preventScroll: true })
      onOpen(file)
    }}>{t('Image')}</Tooltip.Trigger>
}

function imageWidget(pos: number, editor: Editor, file: string, handle: Tooltip.Handle<string>, onOpen: (file: string) => void) {
  let renderer: ReactRenderer | undefined
  return Decoration.widget(pos, () => {
    renderer = new ReactRenderer(ImageLink, { editor, as: 'span', props: { file, handle, onOpen } })
    return renderer.element
  }, {
    key: file, side: 1, marks: [], ignoreSelection: true, stopEvent: () => true,
    destroy: () => renderer?.destroy(),
  })
}

export function SummaryImageLinks({ editor, meetingId }: { editor: Editor; meetingId: string }) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const language = useLanguage()
  const [handle] = useState(() => Tooltip.createHandle<string>())
  useEffect(() => {
    if (editor.isDestroyed) return
    let references = new Map<string, string>()
    // Editor decorations are interactive without becoming part of the Markdown, clipboard or undo history.
    editor.registerPlugin(new Plugin<DecorationSet>({
      key,
      state: {
        init: () => DecorationSet.empty,
        apply(tr, previous) {
          if (!tr.docChanged && !tr.getMeta(key)) return previous
          if (!references.size) return DecorationSet.empty
          const widgets: Decoration[] = []
          const used = new Set<string>()
          tr.doc.descendants((node, pos) => {
            if (!node.isTextblock) return
            const file = node.type.name === 'paragraph' && references.get(node.textContent)
            if (file && !used.has(file)) {
              used.add(file)
              widgets.push(imageWidget(pos + node.nodeSize - 1, editor, file, handle, setExpanded))
            }
            return false
          })
          return DecorationSet.create(tr.doc, widgets)
        },
      },
      props: { decorations: state => key.getState(state) },
    }))
    let revision = 0, current = true, lastSummary: string | null | undefined
    const refresh = () => {
      const request = ++revision
      const apply = (refs: SummaryImageRef[]) => {
        if (!current || editor.isDestroyed || request !== revision) return
        references = new Map(refs.map(ref => [ref.paragraph, ref.file]))
        editor.view.dispatch(editor.state.tr.setMeta(key, true).setMeta('addToHistory', false))
      }
      void window.yogurt.coast.summaryImages(meetingId).then(apply, () => apply([]))
    }
    const offCoast = window.yogurt.coast.onChange(id => { if (id === meetingId) refresh() })
    const offNotes = window.yogurt.notes.onChange(note => {
      if (note.meetingId === meetingId && note.enhanced !== lastSummary) {
        lastSummary = note.enhanced
        refresh()
      }
    })
    refresh()
    return () => {
      current = false
      offCoast()
      offNotes()
      if (!editor.isDestroyed) editor.unregisterPlugin(key)
    }
  }, [editor, meetingId, language, handle])
  return <>
    <Tooltip.Root handle={handle} disabled={expanded !== null}>
      {({ payload: file }) => <Tooltip.Portal>
        <Tooltip.Positioner side="top" sideOffset={6} collisionPadding={12} positionMethod="fixed" className="summary-image-positioner">
          <Tooltip.Popup role="tooltip" className="summary-image-preview" data-testid="summary-image-preview">
            {file && <ScreenshotPreview key={file} id={meetingId} file={file} />}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>}
    </Tooltip.Root>
    {expanded && <ScreenshotViewer key={expanded} id={meetingId} file={expanded} onClose={() => setExpanded(null)} />}
  </>
}
