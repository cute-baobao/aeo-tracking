# HyNote AEO Tracking

## Docker 快速启动

从 [GitHub Releases](https://github.com/cute-baobao/aeo-tracking/releases/latest) 下载并解压 `aeo-tracking-docker.zip`。如果已有本机私有迁移包，直接解压该包即可。在解压后的目录中运行以下命令。

```sh
docker compose up -d --build
```

打开 [本地看板](http://127.0.0.1:8741/)。历史数据保存在当前目录的 `aeo-ts-data/`。详见[迁移、离线镜像和备份说明](DOCKER.md)。

## 在 Codex 中查询数据

从 v1.1.0 开始，看板内置只读 MCP，可查询每日提及率、分类与主题、各题表现、回答全文和引用来源。启动看板后，点击「MCP 接入」复制命令，或在同一台电脑上运行以下命令。

```sh
codex mcp add aeo-tracking --url http://127.0.0.1:8741/mcp
```

查询时请保持看板运行。详见[接入说明和提问示例](DOCKER.md#在-codex-中使用内置-mcp)。

## TypeScript 版本

新版本使用 TanStack Start、Hono、Node.js Worker 和 SQLite。数据保存在独立的 `aeo-ts-data/`，不会迁移或修改 Python 版历史。品牌配置读取根目录的 `brand.json`。

需要 Node.js 24 或更新版本及 pnpm。首次安装与构建：

```sh
pnpm install
pnpm build
node scripts/start.mjs --open
```

构建后可双击 Mac 上的「启动 TypeScript 看板.command」。启动只需 Node.js；浏览器打开 http://127.0.0.1:8741/。保持终端开启，Ctrl+C 可停止服务；正在发送的请求结束后 Worker 停止领取新样本。开发模式运行 `pnpm dev`。

首次在题库管理导入 Markdown 并预览保存。新建采集时输入 Key，可先试跑一条，再从同一批次继续。新建和继续采集默认同时最多发送 3 个请求，每次确认时可设为 1–10 的整数。单条试跑只发送 1 个请求。分析单独确认，逐条执行。

暂停或遇到请求错误后，系统停止发送新请求，等待已发出的请求结束并保存结果。遇到限流时，可在「继续采集」里调低并发数。需核对的请求只有在明确选择重试时才会再次发送。Key 不落盘。查看历史和刷新不会触发模型调用。

数据概览默认按题库的「细分类别」汇总，可切换为「场景」或「提问类型」。点击分组查看该组趋势、题目和回答。批次详情按采集时的题库快照分组，显示各组已返回和计划采集的回答数。

在「题库管理 → 自定义主题」创建主题并选择题目。同一题可以加入多个主题。「数据概览 → 自定义主题提及率」分别显示选中日和所选区间的 HyNote 提及率。主题成员按题号关联，调整主题后会按现有回答重新统计。

备份 `aeo-ts-data/` 和 `brand.json`。数据库及原始响应包含明文回答和题目。采集与分析使用真实 OpenAI API 时可能产生费用，实际模型权限和账单需通过单条试跑核对。

离线验收：

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm test:browser
```

浏览器验收使用本机 Google Chrome 和隔离的模拟数据。可用 `AEO_TEST_COMPILED=1 pnpm test` 在构建后验证编译出的 Worker。
