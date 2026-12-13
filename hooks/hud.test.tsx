import { expect, test } from 'claude-code/testing'

const T = { plugin: 'hud', surface: 'terminal' } as const
const TABLE = 'Intro\n\n| Layer | What | How |\n|---|---|---|\n| **Terminal** | Font | `settings` |\n| Shell | Prompt | .zshrc |\n\nAfter.'

test('a reply with a table draws a HUD table', async $ => {
  const ui = await $.ui.mount({ ...T, component: 'AssistantMessage', props: { text: TABLE, isFirstOfReply: true } })
  expect(await ui.find({ type: 'Markdown' })).toBeDefined()
  await ui.unmount()
})

test('the panel draws its gauge and waveform rasters', async $ => {
  const ui = await $.ui.mount({
    ...T, component: 'Pane', requestId: 'hud',
    props: { title: 'SYS.HUD', isFocused: false, bodyColumns: 48, placement: 'dock' } as never,
  })
  const gauge = await ui.find({ type: 'Raster', key: 'gauge' })
  expect(gauge).toBeDefined()
  // 22 x 11 cells, 12 bytes each, base64.
  expect((gauge?.props as { cells: string }).cells.length).toBe(Math.ceil((22 * 11 * 12) / 3) * 4)
  expect(await ui.find({ type: 'Raster', key: 'wave' })).toBeDefined()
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
