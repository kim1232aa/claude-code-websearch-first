export type WebsearchFirstMode = 'off' | 'soft' | 'session' | 'prompt' | 'strict'

export interface WebsearchFirstSessionState {
  mode: WebsearchFirstMode
  searchCompleted: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'websearch-first': {
      session: WebsearchFirstSessionState
    }
  }
}
