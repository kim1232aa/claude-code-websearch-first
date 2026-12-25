import { expect, mock, test } from 'claude-code/testing'
import { isSearchBootstrapCall, isSearchTool } from './register'

const startSession = async ($: any, on: any) => {
  mock.store(on)
  on('ui.status', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'websearch-first' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('classic.SessionStart', () => ({}))
  on('prompt.submit', (_: unknown, e: { text: string; context?: readonly string[]; origin?: unknown }) => ({
    text: e.text,
    context: e.context,
    origin: e.origin,
  }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await setMode($, 'session')
}

const callTool = ($: any, input: any): Promise<any> => $.tool.call(input)
const submitPrompt = ($: any, text: string): Promise<any> => $.prompt.submit({ text, wait: false })
const runCommand = ($: any, args: string): Promise<any> => $.command.run({ command: 'websearch-first', args })
const setMode = ($: any, mode: string) => runCommand($, `mode ${mode}`)

test('default session mode blocks tools until WebSearch succeeds', async ($, on) => {
  mock.store(on)
  on('ui.status', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'websearch-first' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))

  let searchResult: { result?: unknown; isError?: boolean; deny?: string } = { result: {} }
  on('tool.call', (_: any, e: { tool: string }): any => {
    if (e.tool === 'WebSearch') return searchResult
    return { result: {} }
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await setMode($, 'session')

  const denied = await callTool($, { tool: 'Bash', command: 'echo before search' })
  expect('deny' in denied).toBe(true)
  expect('deny' in denied && denied.deny.includes('和当前问题相关')).toBe(true)

  const searched = await callTool($, { tool: 'WebSearch', query: 'latest Claude Code hooks' })
  expect('deny' in searched).toBe(false)

  const allowed = await callTool($, { tool: 'Bash', command: 'echo after search' })
  expect('deny' in allowed).toBe(false)

  searchResult = { result: {}, isError: true }
  await setMode($, 'session')
  const failedSearch = await callTool($, { tool: 'WebSearch', query: 'failed search' })
  expect('deny' in failedSearch || failedSearch.isError === true).toBe(true)
  const stillDenied = await callTool($, { tool: 'Bash', command: 'echo still locked' })
  expect('deny' in stillDenied).toBe(true)

  searchResult = { deny: 'upstream search failed' }
  await setMode($, 'session')
  const deniedSearch = await callTool($, { tool: 'WebSearch', query: 'denied search' })
  expect('deny' in deniedSearch).toBe(true)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo still denied' }))).toBe(true)
})

test('ToolSearch can load search tools but cannot unlock the gate', async ($, on) => {
  await startSession($, on)

  const bootstrap = await callTool($, {
    tool: 'ToolSearch',
    query: 'select:WebSearch',
  })
  expect('deny' in bootstrap).toBe(false)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo still blocked' }))).toBe(true)

  await callTool($, { tool: 'WebSearch', query: 'after ToolSearch bootstrap' })
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo unlocked' }))).toBe(false)
})

test('ToolSearch bootstrap matcher only accepts web search queries', () => {
  expect(isSearchBootstrapCall('ToolSearch', { query: 'select:WebSearch' })).toBe(true)
  expect(isSearchBootstrapCall('ToolSearch', { query: 'select:mcp__research__web_search' })).toBe(true)
  expect(isSearchBootstrapCall('ToolSearch', { query: 'select:Read' })).toBe(false)
  expect(isSearchBootstrapCall('Bash', { query: 'select:WebSearch' })).toBe(false)
})

test('websearchmcp and web_search MCP tools unlock the session', async ($, on) => {
  mock.store(on)
  on('ui.status', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'websearch-first' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await setMode($, 'session')

  const firstMcp = await callTool($, {
    tool: 'mcp__websearchmcp__search',
    query: 'latest Claude Code hooks',
  })
  expect('deny' in firstMcp).toBe(false)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo unlocked' }))).toBe(false)

  await setMode($, 'session')
  const secondMcp = await callTool($, {
    tool: 'mcp__research__web_search',
    query: 'latest Claude Code hooks',
  })
  expect('deny' in secondMcp).toBe(false)
})

test('soft mode reminds without blocking and off mode disables reminders', async ($, on) => {
  await startSession($, on)

  await setMode($, 'soft')
  const softPrompt = await submitPrompt($, 'Explain the current API behavior')
  expect(softPrompt.context?.some((text: string) => text.includes('建议先搜索网络'))).toBe(true)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo soft' }))).toBe(false)

  await setMode($, 'off')
  const offPrompt = await submitPrompt($, 'Answer without a search')
  expect(offPrompt.context?.some((text: string) => text.includes('建议先搜索网络')) ?? false).toBe(false)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo off' }))).toBe(false)
})

test('prompt mode re-arms the gate for each new prompt', async ($, on) => {
  await startSession($, on)
  await setMode($, 'prompt')

  const firstPrompt = await submitPrompt($, 'First question')
  expect(firstPrompt.context?.some((text: string) => text.includes('和当前问题相关的网络搜索'))).toBe(true)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo blocked' }))).toBe(true)

  await callTool($, { tool: 'WebSearch', query: 'first question' })
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo allowed' }))).toBe(false)

  await submitPrompt($, 'Second question')
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo blocked again' }))).toBe(true)
})

test('strict mode follows prompt behavior while Stop is unavailable', async ($, on) => {
  await startSession($, on)
  const switched = await setMode($, 'strict')
  expect(switched.text?.includes('当前等同 prompt')).toBe(true)

  const firstPrompt = await submitPrompt($, 'Strict first question')
  expect(firstPrompt.context?.some((text: string) => text.includes('和当前问题相关的网络搜索'))).toBe(true)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo blocked' }))).toBe(true)

  await callTool($, { tool: 'WebSearch', query: 'strict mode search' })
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo allowed' }))).toBe(false)

  await submitPrompt($, 'Strict second question')
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo blocked again' }))).toBe(true)
})

test('child agent tools bypass the main session gate', async ($, on) => {
  await startSession($, on)

  const allowed = await callTool($, {
    tool: 'Bash',
    command: 'echo child agent',
    agentId: 'child-1',
  })
  expect('deny' in allowed).toBe(false)
})

test('classic SessionStart re-arms the gate for clear, resume, and fork', async ($, on) => {
  await startSession($, on)

  for (const source of ['clear', 'resume', 'fork'] as const) {
    await callTool($, { tool: 'WebSearch', query: `before ${source}` })
    expect('deny' in (await callTool($, { tool: 'Bash', command: `echo allowed before ${source}` }))).toBe(false)

    await $.classic.SessionStart({ source })
    expect('deny' in (await callTool($, { tool: 'Bash', command: `echo blocked after ${source}` }))).toBe(true)
  }
})

test('repeated SessionStart events keep the command usable', async ($, on) => {
  await startSession($, on)

  await $.classic.SessionStart({ source: 'startup' })
  await $.classic.SessionStart({ source: 'clear' })
  await $.classic.SessionStart({ source: 'resume' })
  await $.classic.SessionStart({ source: 'fork' })

  const status = await runCommand($, 'status')
  expect(status.text?.includes('session')).toBe(true)
})

test('compact preserves the unlock while clear re-arms the gate', async ($, on) => {
  await startSession($, on)
  await callTool($, { tool: 'WebSearch', query: 'before compact' })
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo unlocked' }))).toBe(false)

  await $.classic.SessionStart({ source: 'compact' })
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo still unlocked' }))).toBe(false)

  await $.classic.SessionStart({ source: 'clear' })
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo locked after clear' }))).toBe(true)
})

test('prompt state-write failure drops the prompt and keeps tools locked', async ($, on) => {
  let failStateWrites = false
  on('state.set', (_: any, e: any, next: any) =>
    failStateWrites ? ({ deny: 'storage unavailable' } as any) : next(e))
  await startSession($, on)
  await setMode($, 'prompt')
  await callTool($, { tool: 'WebSearch', query: 'unlock before failure' })

  failStateWrites = true
  const dropped = await submitPrompt($, 'Question with state failure')
  expect('drop' in dropped).toBe(true)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo fail closed' }))).toBe(true)
  failStateWrites = false
})

test('mode change state-write failure does not switch to a relaxed state', async ($, on) => {
  let failStateWrites = false
  on('state.set', (_: any, e: any, next: any) =>
    failStateWrites ? ({ deny: 'storage unavailable' } as any) : next(e))
  await startSession($, on)
  await setMode($, 'soft')

  failStateWrites = true
  const failed = await setMode($, 'strict')
  expect(failed.text?.includes('失败')).toBe(true)

  const status = await runCommand($, 'status')
  expect(status.text?.includes('strict')).toBe(true)
  expect(status.text?.includes('等待网络搜索')).toBe(true)
  failStateWrites = false
})

test('search matching accepts explicit web-search markers and rejects plain websearch MCP names', () => {
  expect(isSearchTool('mcp__acme__web_searcher')).toBe(true)
  expect(isSearchTool('mcp__acme__web-search-query')).toBe(true)
  expect(isSearchTool('mcp__acme__do_web_search_v2')).toBe(true)
  expect(isSearchTool('mcp__research__websearch__query')).toBe(false)
})

test('mode command reports usage and keeps the previous mode for an invalid value', async ($, on) => {
  await startSession($, on)

  await setMode($, 'soft')
  const invalid = await runCommand($, 'mode unknown')
  expect(invalid.text?.includes('off|soft|session|prompt|strict')).toBe(true)

  const status = await runCommand($, 'status')
  expect(status.text?.includes('soft')).toBe(true)
})

test('default mode only reminds and never blocks tools', async ($, on) => {
  mock.store(on)
  on('ui.status', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'websearch-first' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: unknown, e: { text: string; context?: readonly string[] }) => ({ text: e.text, context: e.context }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  const prompt = await submitPrompt($, 'A new question')
  expect(prompt.context?.some((text: string) => text.includes('建议先搜索网络'))).toBe(true)
  expect('deny' in (await callTool($, { tool: 'Bash', command: 'echo not blocked' }))).toBe(false)
})
