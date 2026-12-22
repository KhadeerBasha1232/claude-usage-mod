/** One finished reply: when it ended, its estimated cost in US dollars, and the tokens it wrote. */
export type Reply = { at: number; cost: number; output?: number }

declare module 'claude-code' {
  interface PluginState {
    'usage-band': { replies: Shaped<Reply[]> }
  }
}
