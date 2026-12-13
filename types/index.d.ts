export type ToolEntry = {
  id: string
  tool: string
  target: string
  ms: number | null
  state: 'RUN' | 'OK' | 'ERR'
}

export type Turn = { startedAt: number | null; endedAt: number | null }

declare module 'claude-code' {
  interface PluginState {
    hud: {
      tick: number
      tools: ToolEntry[]
      turn: Turn
      sessionStartedAt: number
      isWorking: boolean
    }
  }
}
