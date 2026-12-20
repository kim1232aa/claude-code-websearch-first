import type { EngineInterface, Register, ToolCallResult } from 'claude-code'
import type { WebsearchFirstMode, WebsearchFirstSessionState } from '../types'

export type Mode = WebsearchFirstMode

export const MODES: readonly Mode[] = ['off', 'soft', 'session', 'prompt', 'strict']

const PLUGIN_NAME = 'websearch-first' as const
const COMMAND_NAME = 'websearch-first' as const
const DEFAULT_MODE: Mode = 'session'
const SAFE_MODE: Mode = 'strict'
const MODE_KEY = 'mode'
const SESSION_STATE = { plugin: 'websearch-first', key: 'session' } as const
const SEARCH_GUIDANCE = '网络搜索必须围绕当前用户最新问题：提取核心目标、对象、技术名词、版本和约束来生成具体查询；可以翻译或使用同义词，但不要为了完成搜索而随机搜索无关的技术、框架或官方文档。搜索结果必须能直接帮助回答当前问题。'
const REMINDER = `请先完成一次网络搜索。${SEARCH_GUIDANCE} 原生 WebSearch 或 Web Search MCP 工具都可以。`
const TOOL_DENY = `${PLUGIN_NAME}: 当前模式要求先完成网络搜索。${SEARCH_GUIDANCE} 请先调用 WebSearch 或 websearch MCP 工具。`
const USAGE = `用法：/websearch-first mode <${MODES.join('|')}> 或 /websearch-first status`

export function isMode(value: unknown): value is Mode {
  return typeof value === 'string' && (MODES as readonly string[]).includes(value)
}

export function requiresSearch(mode: Mode): boolean {
  return mode === 'session' || mode === 'prompt' || mode === 'strict'
}

export function isSearchTool(tool: string): boolean {
  const normalized = tool.toLowerCase()
  return normalized === 'websearch'
    || normalized.includes('websearchmcp')
    || normalized.includes('web_search')
    || normalized.includes('web-search')
}

export function isSearchBootstrapCall(tool: string, input: unknown): boolean {
  if (tool.toLowerCase() !== 'toolsearch') return false
  if (typeof input !== 'object' || input === null || !('query' in input)) return false

  const query = (input as { query?: unknown }).query
  if (typeof query !== 'string') return false
  const normalized = query.toLowerCase()
  return normalized.includes('websearch')
    || normalized.includes('web_search')
    || normalized.includes('web-search')
    || normalized.includes('web search')
}

function initialState(mode: Mode): WebsearchFirstSessionState {
  return {
    mode,
    searchCompleted: !requiresSearch(mode),
  }
}

function statusText(state: WebsearchFirstSessionState): string {
  const label = state.mode === 'strict' ? 'strict（当前等同 prompt）' : state.mode
  if (!requiresSearch(state.mode)) {
    return `${PLUGIN_NAME} 当前模式：${label}；搜索门禁未启用。`
  }
  return `${PLUGIN_NAME} 当前模式：${label}；${state.searchCompleted ? '已完成网络搜索。' : '等待网络搜索。'}`
}

async function readMode($: EngineInterface): Promise<Mode> {
  const value = await $.store.get(MODE_KEY)
  return isMode(value) ? value : DEFAULT_MODE
}

async function readSessionState($: EngineInterface): Promise<WebsearchFirstSessionState> {
  const { value } = await $.state.get(SESSION_STATE)
  if (value !== undefined && isMode(value.mode) && typeof value.searchCompleted === 'boolean') {
    return value
  }
  return initialState(DEFAULT_MODE)
}

let failClosed = false

function markFailure($: EngineInterface): void {
  failClosed = true
  $.ui.status(`${PLUGIN_NAME}: 状态存储不可用，已进入安全锁定。`)
}

async function writeSessionState($: EngineInterface, state: WebsearchFirstSessionState): Promise<boolean> {
  try {
    const result = await $.state.set(SESSION_STATE, state)
    if (!result.isSet) {
      markFailure($)
      return false
    }
    failClosed = false
    return true
  } catch {
    markFailure($)
    return false
  }
}

function lockedState(mode: Mode): WebsearchFirstSessionState {
  return { mode, searchCompleted: false }
}

async function loadSessionState($: EngineInterface): Promise<WebsearchFirstSessionState> {
  if (failClosed) return lockedState(SAFE_MODE)

  try {
    return await readSessionState($)
  } catch {
    markFailure($)
    return lockedState(SAFE_MODE)
  }
}

function showStatus($: EngineInterface, state: WebsearchFirstSessionState): void {
  $.ui.status(statusText(state))
}

function isSuccessful(result: ToolCallResult): boolean {
  return !('deny' in result) && result.isError !== true
}

async function initializeSession($: EngineInterface): Promise<void> {
  failClosed = false

  try {
    await $.command.register({
      name: COMMAND_NAME,
      description: '设置或查看网络搜索前置模式',
      argumentHint: 'mode <off|soft|session|prompt|strict> | status',
    })
  } catch {
    // The host replaces a command registered under the same name; a failure
    // here must not stop the session lifecycle or the search gate below.
  }

  let mode: Mode = DEFAULT_MODE
  try {
    mode = await readMode($)
  } catch {
    markFailure($)
    return
  }

  const state = initialState(mode)
  if (await writeSessionState($, state)) showStatus($, state)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await initializeSession($)
    return next(e)
  }).catch(($, e, next) => {
    if (!next.called) markFailure($)
    return next(e)
  })

  on('classic.SessionStart', async ($, e, next) => {
    if (e.source === 'compact') return next(e)
    await initializeSession($)
    return next(e)
  }).catch(($, e, next) => {
    if (!next.called) markFailure($)
    return next(e)
  })

  on('command.run', { command: COMMAND_NAME }, async ($, e) => {
    const args = e.args.trim()
    const current = await loadSessionState($)

    if (args === '' || args.toLowerCase() === 'status') {
      return { text: statusText(current) }
    }

    const match = /^mode\s+(\S+)$/i.exec(args)
    const requested = match?.[1]?.toLowerCase()
    if (!isMode(requested)) {
      return { text: USAGE }
    }

    const nextState = initialState(requested)
    if (!(await writeSessionState($, nextState))) {
      return { text: `${PLUGIN_NAME}: 模式切换失败，当前模式未改变。` }
    }

    try {
      await $.store.set(MODE_KEY, requested)
    } catch {
      await writeSessionState($, current)
      markFailure($)
      return { text: `${PLUGIN_NAME}: 模式保存失败，当前模式未改变。` }
    }

    showStatus($, nextState)
    const strictNote = requested === 'strict' ? '（当前等同 prompt）' : ''
    return { text: `${PLUGIN_NAME}: 已切换到 ${requested} 模式${strictNote}。` }
  }).catch(() => ({ text: `${PLUGIN_NAME}: 模式切换失败，当前模式未改变。` }))

  on('prompt.submit', async ($, e, next) => {
    const state = await loadSessionState($)
    const ownCommand = (e as any).command?.name === COMMAND_NAME
    const isUserPrompt = (e as any).isMeta !== true && !ownCommand
    let nextState = state

    if (isUserPrompt && (state.mode === 'prompt' || state.mode === 'strict')) {
      nextState = { ...state, searchCompleted: false }
      if (!(await writeSessionState($, nextState))) {
        return { drop: `${PLUGIN_NAME}: 无法记录搜索状态，已拒绝本次提交。` }
      }
      showStatus($, nextState)
    }

    if (isUserPrompt && (state.mode === 'soft' || state.mode === 'prompt' || state.mode === 'strict')) {
      return next({ ...e, context: [...((e as any).context ?? []), REMINDER] })
    }

    return next(e)
  }).catch(() => ({ drop: `${PLUGIN_NAME}: 无法确认搜索状态，已拒绝本次提交。` }))

  on('tool.call', async ($, e, next) => {
    const state = await loadSessionState($)

    if (e.agentId !== undefined || !requiresSearch(state.mode) || state.searchCompleted) {
      return next(e)
    }

    const toolName = String(e.tool)
    if (!isSearchTool(toolName) && !isSearchBootstrapCall(toolName, e)) {
      return { deny: TOOL_DENY }
    }

    const result = await next(e)
    if (!isSearchTool(toolName)) return result
    if (!isSuccessful(result)) return result
    if (state.searchCompleted) return result

    const unlocked = { ...state, searchCompleted: true }
    if (await writeSessionState($, unlocked)) {
      showStatus($, unlocked)
    } else if (state.mode !== SAFE_MODE) {
      const emergency = lockedState(SAFE_MODE)
      await writeSessionState($, emergency)
      showStatus($, emergency)
    }
    return result
  }).catch(() => ({ deny: TOOL_DENY }))
}
