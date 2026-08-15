// 常驻豆包 MCP 代理：DSH 插件 <-> 豆包 MCP server
// 对外协议（stdin/stdout，每行一个 JSON）：
//   请求: {"id":N,"query":"...","max":5}
//   响应: {"id":N,"ok":true,"result":"..."} 或 {"id":N,"ok":false,"error":"..."}
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import readline from 'node:readline'

const KEY = process.env.DOUBAO_SEARCH_API_KEY
if (!KEY) { console.error('NO_KEY'); process.exit(1) }

const server = process.env.DOUBAO_SERVER_JS
  ?? `${os.homedir()}/.dsh/mcp-servers/huashu-doubao-search/node_modules/huashu-doubao-search/dist/index.js`

if (!fs.existsSync(server)) { console.error('SERVER_MISSING: ' + server); process.exit(1) }

// spawn 豆包 MCP server（长驻）
const child = spawn('node', [server], { env: { ...process.env, DOUBAO_SEARCH_API_KEY: KEY } })
let buf = ''
const pending = new Map()
let seq = 0

child.stdout.on('data', (d) => {
  buf += d.toString()
  let idx
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim()
    buf = buf.slice(idx + 1)
    if (!line) continue
    let msg
    try { msg = JSON.parse(line) } catch { continue }
    if (msg.id !== undefined && pending.has(msg.id)) {
      pending.get(msg.id)(msg)
      pending.delete(msg.id)
    }
  }
})
child.stderr.on('data', (d) => { process.stderr.write('[mcp] ' + d.toString()) })

function rpc(method, params) {
  const rid = `r${++seq}`
  return new Promise((resolve) => {
    pending.set(rid, resolve)
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: rid, method, params }) + '\n')
  })
}

// 初始化
const init = await rpc('initialize', {
  protocolVersion: '2025-03-26', capabilities: {},
  clientInfo: { name: 'dsh-doubao-bridge', version: '0.1' },
})
child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized', params: {} }) + '\n')
console.error('[bridge] initialized, serverInfo:', JSON.stringify(init?.result?.serverInfo ?? {}))

// 对外请求循环
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', async (line) => {
  line = line.trim()
  if (!line) return
  let req
  try { req = JSON.parse(line) } catch { return }
  try {
    if (req.ping) { console.log(JSON.stringify({ id: req.id, ok: true, pong: true })); return }
    const call = await rpc('tools/call', {
      name: 'doubao_search',
      arguments: { query: String(req.query ?? ''), max_results: Number(req.max ?? 5) },
    })
    const content = call?.result?.content ?? []
    const text = content.map(c => c.text ?? '').join('')
    console.log(JSON.stringify({ id: req.id, ok: !call?.result?.isError, result: text.slice(0, 30000) }))
  } catch (e) {
    console.log(JSON.stringify({ id: req.id, ok: false, error: e.message }))
  }
})
