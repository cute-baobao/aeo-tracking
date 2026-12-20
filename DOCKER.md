# 用 Docker 运行 AEO Tracking

## 换电脑并带上历史记录

1. 在新电脑安装并启动 Docker Desktop。Linux 也可以使用 Docker Engine 和 Compose v2。
2. 私下传输 `aeo-private-*.zip`，完整解压到一个新的空文件夹。保留隐藏文件 `.dockerignore`。不要覆盖另一台电脑上的已有数据。
3. 在包含 `compose.yaml` 的文件夹内打开终端，运行以下命令。首次启动需要联网下载 Node 基础镜像，无需安装 Node、pnpm 或 Python。

```sh
docker compose up -d --build
```

打开 [本地看板](http://127.0.0.1:8741/)，在「采集记录」核对日期和已完成的回答数。查看历史无需 Key。重新采集时再输入 Key，会产生新请求。

## 全新安装

从 [GitHub Releases](https://github.com/cute-baobao/aeo-tracking/releases/latest) 下载 `aeo-tracking-docker.zip`，解压后按上面的方式启动。公开包不含题库、回答或密钥。也可直接克隆仓库并在根目录运行同一命令，源码构建会额外下载并编译依赖。

### 离线使用已构建的镜像

准备同一版本的压缩包和对应的镜像文件。Intel 或 AMD 电脑选择 `amd64`，Apple 芯片 Mac 或其他 ARM64 电脑选择 `arm64`。使用 Linux 容器模式。在解压后的文件夹中，按架构选择一条加载命令，然后启动。

```sh
docker load -i aeo-tracking-linux-amd64.tar.gz
# ARM64 电脑改用 docker load -i aeo-tracking-linux-arm64.tar.gz
docker compose up -d --no-build
```

## 日常使用和备份

- 仅在这台电脑的 `127.0.0.1:8741` 提供服务，请勿对外开放。已有本地版占用该端口时，先停止本地版。不要让两个实例同时使用同一个数据目录。
- 运行 `docker compose logs --tail 50` 查看日志。使用 `docker compose down` 停止，之后用 `docker compose up -d` 启动。
- 数据在解压目录的 `aeo-ts-data/`，品牌配置为 `brand.json`。请保留整个解压目录。后续迁移前，先在页面暂停并等待任务结束，再运行 `docker compose down`，将目录连同隐藏文件一起私下复制。更新程序前先备份，避免用空目录覆盖已有数据。
- 在有开发环境的源码目录中，运行 `pnpm build` 后用 `python3 scripts/pack.py --private` 为默认数据目录生成新的私有迁移包。迁移包包含明文回答，只应通过可信渠道传输。省略 `--private` 会生成不含采集数据的程序包，其中包含项目的 `brand.json`，请勿混用。
