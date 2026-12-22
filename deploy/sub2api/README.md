# 云汇的 Sub2API 服务端

云汇 0.6.12 通过 HTTP 对接[官方 Sub2API v0.2.26](https://github.com/Wei-Shaw/sub2api/releases/tag/v0.2.26)。[版本覆盖文件](compose.version.yaml)锁定经核对的 GHCR 多架构镜像摘要（Linux amd64 / arm64），对应[源码提交 `9494105`](https://github.com/Wei-Shaw/sub2api/tree/9494105c7e350937a61bd78b3f913a5a10867f58)。不依赖 `latest`。服务端使用 PostgreSQL 和 Redis，不放进 Electron，不随桌面应用自动启动。

## 已有实例：只升级服务端镜像

先确认原安装方式与版本；本步骤仅用于**已有且服务名为 `sub2api` 的 Compose 项目**。二进制或 systemd 安装请按[官方发布页](https://github.com/Wei-Shaw/sub2api/releases/tag/v0.2.26)选择同平台程序并核对 `checksums.txt`，不要另起一套空库。

1. 在维护窗口停止业务写入，记录旧镜像摘要、原 Compose 文件和项目名。备份并验证可恢复的 PostgreSQL 数据、Redis 持久数据、`/app/data`、原 `.env`（含 JWT/TOTP 密钥）及云汇会员账本。不要轮换密钥或更新数据库主版本。
2. 只复制本目录的 `compose.version.yaml` 到**原部署目录**。沿用原来的项目名、环境文件、配置文件与所有覆盖参数；将 `-f compose.version.yaml` 放在原文件列表最后。例如原来只有 `docker-compose.yml`：

   ```sh
   docker compose -f docker-compose.yml -f compose.version.yaml config --images
   docker compose -f docker-compose.yml -f compose.version.yaml pull sub2api
   docker compose -f docker-compose.yml -f compose.version.yaml up -d --no-deps --wait sub2api
   docker compose -f docker-compose.yml -f compose.version.yaml exec -T sub2api /app/sub2api -version
   ```

3. 确认输出 `Sub2API 0.2.26`，检查原地址的 `/health`，使用普通分组 Key 在云汇同步模型、查余额。之后重启服务仍应带上相同的版本覆盖文件。升级可能执行数据库迁移；如果失败，停止继续写入，按原项目配置恢复升级前的数据和旧镜像，再核对登录及账本。不要把旧镜像直接接到未确认兼容的新数据库，也不要执行 `down -v`。

## 首次自建：独立实例

需要能运行 Linux 容器的 Docker 和 Compose v2（支持 `up --wait`）。在本目录复制 `env.example` 为 `.env`，填写管理员邮箱和各自独立的随机密码。`JWT_SECRET` 和 `TOTP_ENCRYPTION_KEY` 各用独立的 32 字节随机值（64 个十六进制字符）；其他密码也可用 `openssl rand -hex 32` 各生成一次。限制 `.env` 读取权限，勿提交或分享。必填值为空时 Compose 会拒绝启动。

```sh
docker compose config --quiet
docker compose pull
docker compose up -d --wait
docker compose exec -T sub2api /app/sub2api -version
curl --fail http://127.0.0.1:8080/health
```

默认仅 `127.0.0.1:8080` 对宿主机开放；`SUB2API_PORT` 可改端口。PostgreSQL/Redis 不发布端口，三个服务的数据分别保存在命名卷。使用 `docker compose stop` 可停止且保留数据。远程访问请在同一主机使用自己的 HTTPS 反向代理，不直接开放数据库、Redis 或 HTTP 管理端口。

## 在云汇使用

1. 在 Sub2API 管理端配置获准使用的上游账号和分组，用普通用户创建该分组的 **API Key**。云汇桌面端不需要管理员密码或 Admin Key。
2. 在云汇 **供应商 → 添加供应商** 选择 **Sub2API 自建网关**。同机填 `http://127.0.0.1:8080`；异机填实例的 HTTPS 地址，不要填云汇自己的网关端口（默认 `3425`）。默认协议是 OpenAI Responses，可按分组改为 Chat、Anthropic 或 Gemini。保存后同步模型，用余额查询验证 `/v1/usage`，两者均不发起模型推理。
3. 已部署的云端厂商目录不会被升级覆盖。若目录中没有新预设，选“自定义供应商”，填写相同地址和协议，余额类型选 **Sub2API**。不要为导入一个预设覆盖线上精选目录。会员和目录后台另见[会员配置](../../docs/MEMBERSHIP.md)和[目录同步](../../docs/CATALOG_SYNC.md)。
