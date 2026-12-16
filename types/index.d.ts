export type ToolEntry = {
  id: string
  tool: string
  target: string
  ms: number | null
  state: 'RUN' | 'OK' | 'ERR'
  /** When the call started (epoch ms); absent on entries stored by an older version. */
  at?: number
}

/** One usage window: `five_hour`, `seven_day`, or a gateway's `spend_limit`. */
export type LimitRow = { kind: string; percentUsed: number; resetsAt: number | null }

/** What the desktop panel shows about the session, refreshed as the engine measures it. */
export type Vitals = {
  model: string | null
  branch: string | null
  /** Context used, 0 to 100; null before the first response. */
  contextPercent: number | null
  contextWindow: number | null
  limits: LimitRow[]
  costUsd: number | null
  /** When the prompt cache goes cold (epoch ms); null when nothing is cached. */
  cacheExpiresAt: number | null
}

/** A subagent or teammate, as the panel lists it. */
export type AgentRow = { id: string; description: string; type: string; status: string; startedAt: number }

export type Turn = { startedAt: number | null; endedAt: number | null }

declare module 'claude-code' {
  interface PluginState {
    hud: {
      tick: number
      second: number
      tools: ToolEntry[]
      turn: Turn
      sessionStartedAt: number
      isWorking: boolean
      /** Which backdrop the desktop draws: a key of SCENES in register.tsx. */
      scene: string
      vitals: Vitals
      agents: AgentRow[]
      /** Whether the HUD panel is open and drawn; the horizon darkens behind it. */
      paneOpen: boolean
    }
  }
}
