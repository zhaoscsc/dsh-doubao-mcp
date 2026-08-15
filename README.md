# dsh-doubao-mcp

Doubao Search（豆包搜索）MCP 工具插件，for DeepSeek Harness（DSH）。

在 DSH 会话中注册 `doubao_search` 工具，由常驻 node 桥接进程连接 `huashu-doubao-search` MCP server（豆包搜索，含头条、抖音百科等字节独家信源，专为 AI agent 设计的结构化搜索结果）。API key 从 DSH 凭据库解析，不硬编码、不读其他工具的配置文件。

## 架构

```
doubao_search 工具调用
  → dsh-doubao-mcp 插件（DoubaoBridge 常驻进程，插件加载时 spawn 一次）
  → bridge.mjs（MCP stdio client，与 server 长连接）
  → huashu-doubao-search MCP server（node dist/index.js）
key 从 DSH credentials 服务（~/.dsh/.credentials.yaml）解析 → 注入 bridge 环境变量
```

## 仓库内容

| 文件 | 说明 |
| --- | --- |
| `dsh.plugin.json` | 插件清单（inject: tools / credentials / subprocess） |
| `package.json` | 包元数据 + `dsh.bundle.patch` 声明 |
| `cordis.patch.yml` | 插件行 insert patch |
| `lib/index.js` | 宿主代码：DoubaoBridge + doubao_search 工具注册 |
| `bridge.mjs` | 常驻 MCP stdio 代理（需放到 `~/.dsh/mcp-servers/huashu-doubao-search/`） |

> 本仓库**不含任何密钥/凭据**，可放心公开。API key 永远只存在本机 `~/.dsh/.credentials.yaml`。

## 新电脑安装（约 3 分钟）

前置：DSH 已可运行（`npm exec @deepseek-ai/dsh web`），有 Node.js 和 pnpm。

### 1. 安装 MCP server 并放置 bridge

插件硬编码了 bridge 路径 `$HOME/.dsh/mcp-servers/huashu-doubao-search/bridge.mjs`，所以这个目录必须存在：

```bash
mkdir -p ~/.dsh/mcp-servers/huashu-doubao-search
cd ~/.dsh/mcp-servers/huashu-doubao-search
npm install github:alchaincyf/huashu-doubao-search

# 把本仓库里的 bridge.mjs 复制进去
cp <你 clone 本仓库的目录>/bridge.mjs ~/.dsh/mcp-servers/huashu-doubao-search/bridge.mjs
```

### 2. 注册插件到 profile

编辑 `~/.dsh/profiles/web/package.json`：

```jsonc
"dependencies": {
  // ...已有依赖,
  "dsh-doubao-mcp": "github:<你的GitHub用户名>/dsh-doubao-mcp"
},
"dsh": {
  "profile": {
    "bundles": [
      // ...已有 bundle,
      "dsh-doubao-mcp"
    ]
  }
}
```

然后安装：

```bash
cd ~/.dsh/profiles/web && pnpm install
```

### 3. 写入 API key

编辑 `~/.dsh/.credentials.yaml`，增加一行：

```yaml
DOUBAO_SEARCH_API_KEY: <火山引擎 API Key>
```

key 在 [火山引擎控制台 → API Key 管理](https://console.volcengine.com/ark) 创建。

### 4. 重启 DSH web 并验证

```bash
lsof -ti :3080 | xargs kill
cd ~ && nohup npm exec @deepseek-ai/dsh web > /tmp/dsh-restart.log 2>&1 &
```

新会话里说"用豆包搜索查一下 XXX"，或直接调用 `doubao_search(query="...", max_results=5)`，能返回结构化结果即成功。

## 开发注意事项

- **pnpm 依赖是副本不是软链**：`file:` / git 依赖装进 `profile/node_modules` 后是实体副本，改插件源码必须重新 `pnpm install`（或手动 cp 同步），否则跑的还是旧代码。
- **工具返回值必须无损 JSON**：`execute` 返回对象不能有 `undefined` 字段值，否则报 "value is not lossless JSON"。
- **bridge 初始化标记走 stderr**：`[bridge] initialized` 出现在 stderr，插件靠它 + timeout 判断握手完成。

## 相关

- MCP server 源码：https://github.com/alchaincyf/huashu-doubao-search
