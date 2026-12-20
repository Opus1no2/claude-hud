import { expect, mock, test } from 'claude-code/testing'
import { COLOR_PROBLEMS, SCENE } from './look'
import { STILLS } from './stills'

const T = { plugin: 'hud', surface: 'terminal' } as const
const TABLE = 'Intro\n\n| Layer | What | How |\n|---|---|---|\n| **Terminal** | Font | `settings` |\n| Shell | Prompt | .zshrc |\n\nAfter.'

test('a reply with a table draws a HUD table', async $ => {
  const ui = await $.ui.mount({ ...T, component: 'AssistantMessage', props: { text: TABLE, isFirstOfReply: true } })
  expect(await ui.find({ type: 'Markdown' })).toBeDefined()
  await ui.unmount()
})

test('the panel draws its helix and activity histogram rasters', async $ => {
  const ui = await $.ui.mount({
    ...T, component: 'Pane', requestId: 'hud',
    props: { title: 'SYS.HUD', isFocused: false, bodyColumns: 48, placement: 'dock' } as never,
  })
  const helix = await ui.find({ type: 'Raster', key: 'helix' })
  expect(helix).toBeDefined()
  // Beside the readouts at 48 columns: 35 x 8 cells, 12 bytes each, base64.
  expect((helix?.props as { columns: number }).columns).toBe(35)
  expect((helix?.props as { cells: string }).cells.length).toBe(Math.ceil((35 * 8 * 12) / 3) * 4)
  expect(await ui.find({ type: 'Raster', key: 'activity' })).toBeDefined()
  await ui.unmount()
})

test('the strip, spinner and backdrop draw', async $ => {
  for (const [component, props] of [
    ['AbovePrompt', { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 5, bodyColumns: 100 }],
    ['Spinner', { word: 'Sauteing', message: null, suffix: '…', mode: 'responding' }],
    ['Underlay', { columns: 120, rows: 30, isWorking: false, view: 'main' }],
  ] as const) {
    const ui = await $.ui.mount({ ...T, component, props } as never)
    expect(await ui.find({ type: 'Text' })).toBeDefined()
    await ui.unmount()
  }
})

test('headings become section bars and code blocks get a frame', async $ => {
  const reply = await $.ui.mount({ ...T, component: 'AssistantMessage', props: { text: '## Status report\n\nAll good.', isFirstOfReply: true } })
  expect(await reply.find({ type: 'Markdown' })).toBeDefined()
  await reply.unmount()
  const code = await $.ui.mount({ ...T, component: 'CodeBlock', props: { language: 'ts', source: 'const a = 1\nconst b = 2\n', isClosed: true } })
  expect(await code.find({ type: 'Code' })).toBeDefined()
  await code.unmount()
})

test('the desktop draws the scene and a vector gauge', async $ => {
  const sky = await $.ui.mount({ plugin: 'hud', surface: 'desktop', component: 'Backdrop', props: { scene: 'sys-hud' } } as never)
  expect(await sky.find({ type: 'Svg' })).toBeDefined()
  await sky.unmount()
  const pane = await $.ui.mount({
    plugin: 'hud', surface: 'desktop', component: 'Pane', requestId: 'hud',
    props: { title: 'SYS.HUD', isFocused: false, bodyColumns: 48, placement: 'dock' } as never,
  })
  expect(await pane.find({ type: 'Svg' })).toBeDefined()
  await pane.unmount()
})

test('the hologram look: the shader over the still scene, a scene that fits, colors Desktop paints', async $ => {

  expect(SCENE.length < 55000).toBe(true)
  expect(SCENE.includes('<image')).toBe(false)
  expect(COLOR_PROBLEMS.some(line => line.startsWith("Desktop won't paint"))).toBe(false)
  const sky = await $.ui.mount({ plugin: 'hud', surface: 'desktop', component: 'Backdrop', props: { scene: 'sys-hud' } } as never)
  expect(await sky.find({ type: 'Shader' })).toBeDefined()
  expect(await sky.find({ type: 'Svg' })).toBeDefined()
  await sky.unmount()
})

test('every backdrop: /hud-scene switches it, its shader draws over its still, its still fits', async $ => {
  const names = ['horizon', 'margins', 'planet', 'corner', 'constellation', 'solar'] as const
  for (const name of names) {
    const { text } = await $.command.run({ command: 'hud-scene', args: name } as never)
    expect((text ?? '').startsWith(`Backdrop: ${name}`)).toBe(true)
    const sky = await $.ui.mount({ plugin: 'hud', surface: 'desktop', component: 'Backdrop', props: { scene: 'sys-hud' } } as never)
    expect(await sky.find({ type: 'Shader' })).toBeDefined()
    expect(await sky.find({ type: 'Svg' })).toBeDefined()
    await sky.unmount()
  }
  for (const still of Object.values(STILLS)) {
    expect(still.length < 55000).toBe(true)
    expect(still.includes('<image')).toBe(false)
  }
  const { text } = await $.command.run({ command: 'hud-scene', args: 'nowhere' } as never)
  expect((text ?? '').startsWith('No backdrop')).toBe(true)
})

test('the desktop panel shows the model, branch, context, limits, cost and live agents', async ($, on) => {
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 124000, window: 200000, percent: 62 },
      rateLimits: [{ kind: 'five_hour', percentUsed: 38, resetsAt: new Date(Date.now() + 2 * 3600_000).toISOString() }],
      cost: { usd: 1.84 },
    },
  }) as never)
  on('session.model', () => ({ value: 'claude-opus-5-5[1m]' }) as never)
  on('vcs.detect', () => ({ vcs: 'git', root: '/', mainRoot: null, revision: null, branch: 'main', defaultBranch: 'main', remote: null }) as never)
  on('agent.list', () => ({
    value: [{ id: 'a1', description: 'Perf analysis', type: 'general-purpose', status: 'running', startTime: Date.now() - 134_000 }],
  }) as never)
  // Starting the session reads every figure once, as the engine's first measure would.
  mock.store(on)
  on('command.register', (_, e) => ({ value: { command: (e as { name: string }).name } }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('theme.set', () => ({ value: {} }) as never)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({
    plugin: 'hud', surface: 'desktop', component: 'Pane', requestId: 'hud',
    props: { title: 'SYS.HUD', isFocused: false, bodyColumns: 60, placement: 'dock' } as never,
  })
  expect((await pane.find({ type: 'Text', text: /OPUS 5\.5 \/\/ main/ }))?.text).toBe('◢ OPUS 5.5 // main')
  expect(await pane.find({ type: 'Text', text: /\$1\.84/ })).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /5H LIMIT/ })).toBeDefined()
  expect(await pane.find({ type: 'Svg', alt: 'Context 62% used' } as never)).toBeDefined()
  expect(await pane.find({ type: 'Text', text: /Perf analysis/ })).toBeDefined()
  await pane.unmount()
})

test('the activity counter passes the model stream through unchanged', async ($, on) => {
  const chunks = [
    { kind: 'text', index: 0, text: 'Hello, ' },
    { kind: 'text', index: 0, text: 'world.' },
  ] as const
  const result = { turnId: 't1', index: 0, answer: 'Hello, world.', toolUses: [], stopReason: 'end_turn', usage: null } as const
  on('turn.step', async function* () {
    for (const c of chunks) yield c
    return result
  })
  const stream = $.turn.step({ turnId: 't1', index: 0, model: 'test', messageCount: 1 } as never)
  const seen: unknown[] = []
  let step = await stream.next()
  for (; step.done !== true; step = await stream.next()) seen.push(step.value)
  expect(seen).toEqual([...chunks])
  expect(step.value).toEqual(result)
})
