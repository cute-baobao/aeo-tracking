# 用 Docker 运行 AEO Tracking

## 换电脑并带上历史记录

1. 在新电脑安装并启动 Docker Desktop。Linux 也可以使用 Docker Engine 和 Compose v2。
2. 私下传输 `aeo-private-*.zip`，完整解压到一个新的空文件夹。保留隐藏文件 `.dockerignore`。不要覆盖另一台电脑上的已有数据。
3. 在包含 `compose.yaml` 的文件夹内打开终端，运行以下命令。首次启动需要联网下载 Node 基础镜像，无需安装 Node、pnpm 或 Python。

```sh
docker compose up -d --build
```

打开 [本地看板](http://127.0.0.1:8741/)，在「采集记录」核对日期和已完成的回答数。查看历史无需 Key。重新采集时再输入 Key，会产生新请求。

## 在 Codex 中使用内置 MCP

MCP 和看板共用一个服务及数据目录。使用本版本的程序启动看板后，在同一台电脑上打开「MCP 接入」即可复制下方命令。每台电脑只需配置一次，查询时请保持看板服务运行。

```sh
codex mcp add aeo-tracking --url http://127.0.0.1:8741/mcp
codex mcp get aeo-tracking
```

在 Codex 新对话中可以直接问「用 aeo-tracking 查看最近一个完整采集日的分类提及率。选出三个品牌未被提及、但竞品频繁出现的问题，结合每轮回答和引用页面提出优化建议。标明题号、轮次和来源，把证据与推测分开。」

| 工具 | 返回数据 |
| --- | --- |
| `aeo_daily` | 各采集日的完整与未完成批次，品牌及竞品的提及率、问题覆盖率、官网引用和已有推荐分析 |
| `aeo_breakdown` | 指定日期按细分类别、场景、提问类型或当前自定义主题汇总 |
| `aeo_questions` | 指定日期各题原文、分类、提及次数和竞品，可筛选零提及 |
| `aeo_answers` | 按日期和题号读取每轮回答全文、模型、命中品牌及正式引用 |
| `aeo_sources` | 按域名统计回答数，或按题号、轮次查询完整链接。正式引用和搜索候选分开查询 |

日期按上海时区计算。提及率为提及该品牌的回答数除以已完成回答数。同日相同配置和题库快照的完整批次合并，未完成批次单列。比较多天时请核对配置和题目原文。自定义主题可以重叠。工具返回的 `nextOffset` 和长回答的 `nextTextOffset` 可用于续读。

接口仅用于本机，使用 Streamable HTTP，无需密钥。工具仅能读取已保存的数据，不启动新采集或分析。查询时选中的回答和来源会进入 Codex 上下文，请勿把端口转发到公网。使用旧版离线镜像时需先升级到包含 MCP 的版本。

## 全新安装

从 [GitHub Releases](https://github.com/cute-baobao/aeo-tracking/releases/latest) 下载 `aeo-tracking-docker.zip`，解压后按上面的方式启动。公开包不含题库、回答或密钥。也可直接克隆仓库并在根目录运行同一命令，源码构建会额外下载并编译依赖。

### 离线使用已构建的镜像

准备同一版本的压缩包和对应的镜像文件。Intel 或 AMD 电脑选择 `amd64`，Apple 芯片 Mac 或其他 ARM64 电脑选择 `arm64`。使用 Linux 容器模式。在解压后的文件夹中，按架构选择一条加载命令，然后启动。

```sh
docker load -i aeo-tracking-linux-amd64.tar.gz
# ARM64 电脑改用 docker load -i aeo-tracking-linux-arm64.tar.gz
docker compose up -d --no-build
```

## 从 v1.0.0 升级

已有 Docker 部署可以直接替换镜像。先暂停采集并等待任务结束，在原部署目录运行 `docker compose down`，备份 `aeo-ts-data/` 和 `brand.json`。从同一版本的发布页下载对应架构的镜像，按上节的 `docker load` 命令加载，再在原部署目录执行 `docker compose up -d --no-build`。打开看板核对历史批次和「MCP 接入」入口。

旧目录仍保留旧版构建文件。如果之后要用 `--build`，请先将新版程序包解压到空目录，在服务停止时复制备份的数据和品牌配置，再从新目录启动。

## 日常使用和备份

- 仅在这台电脑的 `127.0.0.1:8741` 提供服务，请勿对外开放。已有本地版占用该端口时，先停止本地版。不要让两个实例同时使用同一个数据目录。
- 运行 `docker compose logs --tail 50` 查看日志。使用 `docker compose down` 停止，之后用 `docker compose up -d` 启动。
- 数据在解压目录的 `aeo-ts-data/`，品牌配置为 `brand.json`。请保留整个解压目录。后续迁移前，先在页面暂停并等待任务结束，再运行 `docker compose down`，将目录连同隐藏文件一起私下复制。更新程序前先备份，避免用空目录覆盖已有数据。
- 在有开发环境的源码目录中，运行 `pnpm build` 后用 `python3 scripts/pack.py --private` 为默认数据目录生成新的私有迁移包。迁移包包含明文回答，只应通过可信渠道传输。省略 `--private` 会生成不含采集数据的程序包，其中包含项目的 `brand.json`，请勿混用。
