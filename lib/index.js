/**
 * dsh-doubao-mcp — Doubao Search (豆包搜索) for DeepSeek Harness.
 *
 * Registers a `doubao_search` model tool backed by the huashu-doubao-search
 * MCP server. The plugin spawns one persistent node bridge (bridge.mjs) that
 * holds the MCP stdio connection to the server; each tool call sends one
 * line-JSON request over the bridge's stdin and waits for the matching
 * response on its stdout. The API key is resolved from the DSH credential
 * store (`DOUBAO_SEARCH_API_KEY`) at spawn time — never hard-coded.
 */

import { defineTool } from '@deepseek-ai/dsh-tools'

const name = 'dsh-doubao-mcp'
const inject = ['tools', 'credentials', 'subprocess']

const BRIDGE_PATH = `${process.env.HOME}/.dsh/mcp-servers/huashu-doubao-search/bridge.mjs`

/** One long-lived bridge process with a request-id -> resolver map. */
class DoubaoBridge {
  constructor(ctx) {
    this.ctx = ctx
    this.proc = undefined
    this.pending = new Map()
    this.seq = 0
    this.buffer = ''
    this.started = false
  }

  async start() {
    if (this.started) return
    this.started = true
    const credentials = this.ctx.get('credentials')
    const subprocess = this.ctx.get('subprocess')
    if (credentials === undefined || subprocess === undefined) {
      throw new Error('dsh-doubao-mcp: credentials or subprocess service unavailable')
    }
    const key = await credentials.resolve('DOUBAO_SEARCH_API_KEY')
    if (key === undefined) {
      throw new Error('dsh-doubao-mcp: DOUBAO_SEARCH_API_KEY is not configured in the DSH credential store')
    }
    const handle = subprocess.spawn({
      argv: ['node', BRIDGE_PATH],
      cwd: new URL('../', import.meta.url).pathname,
      stdio: { stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' },
      graceMs: 3000,
      env: { DOUBAO_SEARCH_API_KEY: key.value },
    })
    this.proc = handle
    handle.stdout.on('data', (chunk) => this._onData(chunk))
    // Wait for the bridge to finish MCP initialize before serving calls.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('dsh-doubao-mcp: bridge init timeout')), 15000)
      handle.stderr.on('data', (d) => {
        if (String(d).includes('[bridge] initialized')) {
          clearTimeout(timer)
          resolve()
        }
      })
    })
  }

  _onData(chunk) {
    this.buffer += String(chunk)
    let idx
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim()
      this.buffer = this.buffer.slice(idx + 1)
      if (!line) continue
      let msg
      try { msg = JSON.parse(line) } catch { continue }
      if (msg.id !== undefined && this.pending.has(String(msg.id))) {
        const resolve = this.pending.get(String(msg.id))
        this.pending.delete(String(msg.id))
        resolve(msg)
      }
    }
  }

  /** Send one search request and await its response. */
  async search(query, maxResults) {
    await this.start()
    const id = String(++this.seq)
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('doubao_search: bridge response timeout'))
      }, 45000)
      this.pending.set(id, (msg) => { clearTimeout(timer); resolve(msg) })
    })
    this.proc.stdin.write(JSON.stringify({ id, query, max: maxResults }) + '\n')
    const msg = await response
    const out = { ok: Boolean(msg.ok) }
    if (msg.result !== undefined && msg.result !== null) out.result = msg.result
    if (msg.error !== undefined && msg.error !== null) out.error = msg.error
    return out
  }

  dispose() {
    if (this.proc !== undefined) {
      try { this.proc.terminate() } catch { /* already gone */ }
      this.proc = undefined
    }
    this.pending.clear()
  }
}

function apply(ctx) {
  const bridge = new DoubaoBridge(ctx)
  ctx.effect(() => {
    return () => bridge.dispose()
  }, 'dsh-doubao-mcp: bridge lifecycle')

  const tool = defineTool({
    name: 'doubao_search',
    description: '豆包搜索：通过豆包搜索 API（Doubao Search，专为 AI agent 打造的搜索 API）搜索互联网，返回带来源、链接和摘要的结构化结果。参数 query 为搜索关键词；max_results 为最大结果数（默认 5）。',
    parameters: {
      query: { type: 'string', description: '搜索关键词', required: true },
      max_results: { type: 'number', description: '最大结果数（默认 5）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render(_args, value) {
        return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
      },
    },
    async execute(args) {
      const query = String(args.query ?? '')
      if (!query) return { ok: false, error: 'empty query' }
      const max = Number(args.max_results ?? 5)
      try {
        const result = await bridge.search(query, max)
        return result
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    },
  })
  ctx.tools.register(tool)
}

export { apply, inject, name }
