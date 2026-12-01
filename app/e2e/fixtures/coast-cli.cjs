#!/usr/bin/env node
// Only the isolated E2E profile calls this stand-in for the Coast bridge.
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const root = process.env.YOGURT_FAKE_COAST_FIXTURE
const idArg = Number(args[args.indexOf('--id') + 1])
const namedZoom = fs.existsSync(path.join(root, 'named-zoom')) && String(idArg) === fs.readFileSync(path.join(root, 'named-zoom'), 'utf8')
const header = { frame_id: idArg, timestamp: new Date((idArg || 1) * 1000).toISOString() }
const name = "Casey Chen’s screen", heading = 'Juniper observatory expansion', detail = 'Revenue and hiring timeline'
if (args.includes('usage') && args.includes('time')) {
  if (!fs.existsSync(path.join(root, 'bridge-on'))) process.exit(1)
  console.log(JSON.stringify({frame_count: 0, recorded_seconds: 0}))
} else if (args.includes('cover')) {
  const range = args[args.indexOf('--tr') + 1]
  fs.appendFileSync(path.join(root, 'ranges'), range + '\n')
  if (!fs.existsSync(path.join(root, 'ready'))) process.exit(1)
  const [from] = range.split('|')
  const id = new Date(from).getTime() / 1000
  const frames = [{ frame_id: id, timestamp: from, application: 'zoom.us', title: 'Zoom Meeting', ocr_text: 'Product launch dates February March' }]
  console.log(JSON.stringify({ frames, selected_count: 1, total_count: 1 }))
} else if (args.includes('frame')) {
  const id = Number(args[args.indexOf('--id') + 1])
  const camera = fs.existsSync(path.join(root, 'camera-only'))
  if (namedZoom) {
    console.log(JSON.stringify({ ...header, application: 'zoom.us', title: 'Zoom Meeting',
      main_windows: [{ application: 'Zoom', window_title: 'Zoom Meeting', size: '980x260 (100.0%)', visible: '78%',
        texts: ['Meeting', name, heading, detail] }],
      overlays: [{ application: 'Zoom', window_title: 'zoom floating video window', size: '115x200 (9.0%)', visible: '100%', texts: ['Participant'] }] }))
    process.exit(0)
  }
  console.log(JSON.stringify({ frame_id: id, timestamp: new Date(id * 1000).toISOString(), application: 'zoom.us', title: 'Zoom Meeting',
    main_windows: [{ application: 'Zoom', window_title: 'Zoom Meeting', visible: '100%',
      texts: camera ? ['Camera', 'Participants', 'Share'] : ["You are viewing Casey’s screen", 'Product launch dates February March'] }], overlays: [] }))
} else if (args.includes('ocrboxes') && namedZoom) {
  const box = (text, x, y, width) => ({ text, x, y, width, height: 14 })
  console.log(JSON.stringify({ ...header, boxes: [box('Meeting', 45, 4, 70), box(name, 180, 4, 150),
    box(heading, 287, 82, 355), box(detail, 288, 150, 315), box('Participant', 893, 134, 74)] }))
} else if (args.includes('image')) {
  if (!args.includes('--crop') && !namedZoom) process.exit(1)
  const exportDir = path.join(root, 'image-export-dir')
  const out = path.join(fs.existsSync(exportDir) ? fs.readFileSync(exportDir, 'utf8') : process.env.TMPDIR, 'fixture.png')
  fs.copyFileSync(path.join(__dirname, namedZoom ? 'coast-zoom-slide.png' : 'coast-slide.png'), out)
  console.log(out)
} else process.exit(1)
