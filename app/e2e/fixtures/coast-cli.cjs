#!/usr/bin/env node
// Only the isolated E2E profile calls this stand-in for the Coast bridge.
const fs = require('node:fs')
const path = require('node:path')
const args = process.argv.slice(2)
const root = process.env.YOGURT_FAKE_COAST_FIXTURE
if (args.includes('cover')) {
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
  console.log(JSON.stringify({ frame_id: id, timestamp: new Date(id * 1000).toISOString(), application: 'zoom.us', title: 'Zoom Meeting',
    main_windows: [{ application: 'Zoom', window_title: 'Zoom Meeting', visible: '100%',
      texts: camera ? ['Camera', 'Participants', 'Share'] : ["You are viewing Casey’s screen", 'Product launch dates February March'] }], overlays: [] }))
} else if (args.includes('image')) {
  if (!args.includes('--crop')) process.exit(1)
  const exportDir = path.join(root, 'image-export-dir')
  const out = path.join(fs.existsSync(exportDir) ? fs.readFileSync(exportDir, 'utf8') : process.env.TMPDIR, 'fixture.png')
  fs.copyFileSync(path.join(__dirname, 'coast-slide.png'), out)
  console.log(out)
} else process.exit(1)
