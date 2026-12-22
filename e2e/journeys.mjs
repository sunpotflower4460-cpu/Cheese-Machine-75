// End-to-end journeys in a real browser with a synthetic camera.
// Usage: npm run e2e                        Chromium, the scene is played through its camera stack
//        E2E_BROWSER=webkit npm run e2e     Safari's engine, the scene comes from a canvas stream

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { preview } from 'vite'
import { HOT_PIXELS, installCanvasCamera, writeFakeCamera } from './fakeCamera.mjs'

const playwright = createRequire(import.meta.url)('playwright')
const browserName = process.env.E2E_BROWSER ?? 'chromium'
const canvasCamera = browserName !== 'chromium' || process.env.E2E_CAMERA === 'canvas'
const work = mkdtempSync(join(tmpdir(), 'cm75-'))
const shots = process.env.E2E_SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const twice = (frame, from, to) => [{ frame, from, to }, { frame: frame + 1, from, to }]
const SCENES = {
  quiet: { frames: 60, tracks: [] },
  events: { frames: 100, tracks: [...twice(25, [300, 200], [340, 224]), ...twice(60, [120, 350], [150, 330])] },
}
// Chromium uses the file path as the camera's name, and a calibration belongs to one camera:
// so every scene is played from the same path. Chromium loops the file.
const camera = join(work, 'camera.y4m')

const server = await preview({ preview: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
const url = server.resolvedUrls.local[0]
const profile = join(work, 'profile')
const pageErrors = []

async function open(scene, options = {}) {
  if (!canvasCamera) writeFakeCamera(camera, SCENES[scene])
  const context = await playwright[browserName].launchPersistentContext(options.profile ?? profile, {
    ...(canvasCamera ? {} : {
      args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${camera}`],
      permissions: ['camera'],
    }),
    acceptDownloads: true,
    ...(options.device ?? { viewport: { width: 1100, height: 900 } }),
  })
  if (canvasCamera) await context.addInitScript(installCanvasCamera, { ...SCENES[scene], hotPixels: HOT_PIXELS })
  const page = context.pages()[0] ?? await context.newPage()
  page.on('pageerror', (e) => pageErrors.push(e.message))
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(m.text()) })
  await page.goto(url)
  return { context, page }
}
const button = (page, name) => page.getByRole('button', { name })
const nav = (page, name) => page.getByRole('navigation').getByRole('button', { name })
const shot = async (page, name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }) }
const stored = (page, store) => page.evaluate((name) => new Promise((resolve, reject) => {
  const open = indexedDB.open('cheese-machine-75')
  open.onerror = () => reject(open.error)
  open.onsuccess = () => {
    const request = open.result.transaction(name).objectStore(name).getAll()
    request.onsuccess = () => { open.result.close(); resolve(request.result) }
  }
}), store)
const allCrystals = (page) => stored(page, 'crystals')

let failed = 0
async function journey(name, run) {
  try {
    await run()
    console.log(`ok    ${name}`)
  } catch (error) {
    failed += 1
    console.log(`FAIL  ${name}\n${error.stack}`)
    const text = await page.locator('main, #root').first().innerText().catch(() => '')
    console.log(`Page shows:\n${text.slice(0, 1500)}`)
  }
}

let { context, page } = await open('quiet')
if (canvasCamera) {
  console.log(await page.evaluate(() => JSON.stringify({ secure: isSecureContext, media: typeof navigator.mediaDevices, agent: navigator.userAgent })))
}

await journey('1 sample → detail → Studio → Archive', async () => {
  await shot(page, '01-home')
  await nav(page, 'Observe').click()
  await page.getByRole('tab', { name: 'Sample' }).click()
  await shot(page, '02-sample')
  await button(page, 'Save as Observation Crystal').click()
  await button(page, 'Saved. Open details').click()
  await page.getByText('Written by hand as an example').first().waitFor()
  for (const tab of ['Raw', 'Measured', 'Inferred', 'Revised']) {
    await page.getByText(tab, { exact: true }).first().click()
    await shot(page, `03-detail-${tab.toLowerCase()}`)
  }
  await button(page, 'Open in Studio').click()
  assert.match(page.url(), /#\/studio$/)
  assert.notEqual(await page.getByLabel('Event to inspect').inputValue(), '', 'Studio shows the event it was opened for')
  await page.getByLabel('Event to inspect').selectOption('')
  assert.match(page.url(), /#\/studio$/, 'choosing an event keeps the user in Studio')
  await shot(page, '04-studio')
  await nav(page, 'Archive').click()
  await page.goBack()
  assert.match(page.url(), /#\/studio$/)
  await page.reload()
  await nav(page, 'Archive').click()
  await page.getByText('Export backup').waitFor()
})

await journey('2 upload → review → save → detail', async () => {
  await nav(page, 'Observe').click()
  await page.getByRole('tab', { name: 'Upload' }).click()
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640; canvas.height = 360
    const c = canvas.getContext('2d')
    c.fillStyle = '#060606'; c.fillRect(0, 0, 640, 360)
    c.strokeStyle = '#ddd'; c.lineWidth = 2; c.beginPath(); c.moveTo(500, 60); c.lineTo(560, 90); c.stroke()
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await page.getByLabel('Image file').setInputFiles({ name: 'dark.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await page.getByRole('region', { name: 'Candidate review' }).waitFor()
  await shot(page, '05-upload')
  await button(page, 'Save as Observation Crystal').click()
  await button(page, 'Saved. Open details').click()
  const saved = (await allCrystals(page)).find((c) => c.sourceType === 'uploaded-image')
  const { centroid } = saved.pipelineResult.input.thresholdSignal.components.acceptedComponents[0]
  assert.ok(Math.hypot(centroid.x - 530, centroid.y - 75) < 3, `centroid ${JSON.stringify(centroid)}`)
})

await journey('7 unreadable upload is reported, not analysed', async () => {
  await nav(page, 'Observe').click()
  await page.getByRole('tab', { name: 'Upload' }).click()
  await page.getByLabel('Image file').setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') })
  await page.getByRole('alert').getByText('could not be opened').waitFor()
  assert.equal(await button(page, 'Save as Observation Crystal').count(), 0)
})

await journey('4 setup guide → calibration', async () => {
  await page.getByRole('tab', { name: 'Camera' }).click()
  await button(page, 'Start camera').click()
  await page.getByText('Not calibrated').waitFor()
  await page.getByRole('tab', { name: 'Calibrate' }).click()
  await page.getByLabel('Frames').selectOption('30')
  await button(page, 'Start calibration').click()
  await page.getByText('Calibration saved: 5 hot').waitFor({ timeout: 30_000 })
  await page.getByText('Calibration applied').waitFor()
  await shot(page, '06-calibrated')
})

await journey('3 camera single frame: known hot pixels are masked', async () => {
  await page.getByRole('tab', { name: 'Single frame' }).click()
  await button(page, 'Capture frame').click()
  await page.getByRole('region', { name: 'Candidate review' }).waitFor()
  await shot(page, '07-single')
  await button(page, 'Save as Observation Crystal').click()
  await button(page, 'Saved. Open details').waitFor()
  const crystal = (await allCrystals(page)).find((c) => c.sourceType === 'camera')
  assert.equal(crystal.analysisProvenance.calibrationStatus, 'applied')
  assert.ok(crystal.pipelineResult.stateVector.artifactRisk >= 0.6, `artifact risk ${crystal.pipelineResult.stateVector.artifactRisk}`)
  assert.ok(crystal.pipelineResult.qualityAssessment.flags.includes('hot-pixel-overlap-high'))
  assert.equal(crystal.homeCheck.keepAsStrongCandidate, false)
})

await context.close()
;({ context, page } = await open('events'))
let eventId

await journey('6 session → frozen candidates → save', async () => {
  await nav(page, 'Observe').click()
  await button(page, 'Start camera').click()
  await page.getByText('Calibration applied').waitFor()
  await page.getByLabel('Sample', { exact: false }).last().selectOption('10')
  await button(page, 'Start observation').click()
  await page.getByText('2 candidate frames waiting for review').waitFor({ timeout: 40_000 })
  await button(page, 'End session').click()
  await page.getByRole('region', { name: 'Frames waiting for review' }).getByRole('button').first().click()
  await shot(page, '08-session')
  await button(page, 'Save as Observation Crystal').click()
  await button(page, 'Saved. Open details').click()
  const crystal = (await allCrystals(page)).find((c) => c.observationSessionId)
  eventId = crystal.id
  const { centroid } = crystal.pipelineResult.input.thresholdSignal.components.acceptedComponents[0]
  const hits = [[320, 212], [135, 340]].some(([x, y]) => Math.hypot(centroid.x - x, centroid.y - y) < 4)
  assert.ok(hits, `candidate sits on a drawn track: ${JSON.stringify(centroid)}`)
  assert.ok(crystal.pipelineResult.input.temporal.transientScore > 0.9)
  assert.ok(crystal.rawImageUri.startsWith('data:image/png'))
  await page.getByText('Measured', { exact: true }).first().click()
  await page.getByText('Compared with the previous frame').waitFor()
  await shot(page, '09-session-detail')
})

await journey('5 review → history → caution on the next similar event', async () => {
  await page.goto(`${url}#/event/${eventId}`)
  const before = (await allCrystals(page)).find((c) => c.id === eventId)
  await page.getByText('Revised', { exact: true }).first().click()
  await page.getByRole('radio', { name: /Likely artifact/ }).click()
  await page.getByLabel('Note (optional)').fill('drawn by the test')
  await button(page, 'Add review').click()
  await page.getByText('drawn by the test').waitFor()
  await shot(page, '10-reviewed')
  const after = (await allCrystals(page)).find((c) => c.id === eventId)
  assert.deepEqual({ ...after, revisionHistory: [] }, { ...before, revisionHistory: [] }, 'only the Revised layer changed')

  await nav(page, 'Observe').click()
  await page.getByRole('region', { name: 'Frames waiting for review' }).getByRole('button').first().click()
  await page.getByText(/similar events? .*reviewed as likely artifact/).first().waitFor()
  await shot(page, '11-similar-caution')
})

await journey('reload during a session keeps candidates and marks the session interrupted', async () => {
  const waiting = (await stored(page, 'candidates')).length
  assert.ok(waiting > 0)
  await button(page, 'Start camera').click()
  await button(page, 'Start observation').click()
  await page.getByText('Observing', { exact: true }).waitFor()
  await page.reload()
  await page.getByText(/waiting for review/).waitFor()
  assert.ok((await stored(page, 'candidates')).length >= waiting)
  const statuses = (await stored(page, 'sessions')).map((s) => s.status).sort()
  assert.deepEqual(statuses, ['completed', 'interrupted'])

  await button(page, 'Start camera').click()
  await button(page, 'Start observation').click()
  await page.getByText('Observing', { exact: true }).waitFor()
  // The route is restored after the dialog closes, so wait for it instead of reading it at once.
  const warned = page.waitForEvent('dialog').then((dialog) => dialog.dismiss())
  await nav(page, 'Archive').click()
  await warned
  await page.waitForURL(/#\/observe$/)
  await page.getByText('Observing', { exact: true }).waitFor()
  await button(page, 'Stop camera').click()
})

await journey('backup export → import into an empty browser', async () => {
  await nav(page, 'Archive').click()
  await shot(page, '12-archive')
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, 'Export backup').click()])
  const file = join(work, 'backup.json')
  await download.saveAs(file)
  const expected = JSON.parse(readFileSync(file, 'utf8')).crystals.length
  await nav(page, 'Lab').click()
  await shot(page, '13-lab')
  const other = await open('quiet', { profile: join(work, 'phone'), device: playwright.devices['iPhone 13'] && { ...playwright.devices['iPhone 13'], defaultBrowserType: undefined } })
  await nav(other.page, 'Archive').click()
  await other.page.getByLabel('Backup file').setInputFiles(file)
  await other.page.getByText(`Imported ${expected} crystals.`).waitFor()
  assert.equal((await allCrystals(other.page)).length, expected)
  const pages = { Home: '', Observe: 'observe', Archive: 'archive', Studio: 'studio', Lab: 'lab', Event: `event/${eventId}` }
  for (const [name, path] of Object.entries(pages)) {
    await other.page.goto(`${url}#/${path}`)
    await other.page.waitForTimeout(200)
    await shot(other.page, `phone-${name}`)
    const overflow = await other.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, `${name} scrolls sideways by ${overflow}px on a phone`)
  }
  await other.context.close()

  // An observation without candidates is a result too: nothing is saved, but it can be exported.
  const empty = await open('quiet', { profile: join(work, 'empty') })
  await nav(empty.page, 'Archive').click()
  assert.ok(await button(empty.page, 'Export backup').isDisabled())
  await nav(empty.page, 'Observe').click()
  await button(empty.page, 'Start camera').click()
  await button(empty.page, 'Start observation').click()
  await empty.page.waitForTimeout(2000)
  await button(empty.page, 'End session').click()
  await nav(empty.page, 'Archive').click()
  const [nullResult] = await Promise.all([empty.page.waitForEvent('download'), button(empty.page, 'Export backup').click()])
  await nullResult.saveAs(join(work, 'null-result.json'))
  const exported = JSON.parse(readFileSync(join(work, 'null-result.json'), 'utf8'))
  assert.equal(exported.crystals.length, 0)
  assert.ok(exported.sessions[0].analyzedFrameCount > 0)
  await empty.context.close()
})

await journey('no script errors', async () => {
  assert.deepEqual(pageErrors, [])
})

await context.close()
await server.close()
process.exit(failed ? 1 : 0)
