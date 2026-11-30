# 华为云部署接入

此目录提供使用外部 PostgreSQL 和 Redis 的部署配置，可接入华为云 ECS、RDS for PostgreSQL、DCS Redis。它是可执行的连接配置，不是已创建云资源或已经上云的证明。实际资源地址、网络、凭据、TLS和费用由队伍在真实云账号中确认。

## 部署前准备

1. Linux部署主机安装Docker及Compose，放置本项目源码。准备同一VPC内可访问的RDS PostgreSQL和DCS Redis连接地址。
2. 将本目录 `.env.example` 复制为 `.env`，在主机本地填写真实值。三个签名/工具密钥分别使用独立随机字符串，至少32字符。不要复用示例、测试值或登录密码。
3. `DATABASE_URL` 使用 `postgresql+psycopg://用户:URL编码密码@实际主机:端口/库名`；SSL模式及证书参数按实际RDS配置设置。`REDIS_URL` 使用实际 `redis://` 或TLS `rediss://` URL。只开放应用所需的VPC访问，不将数据服务端口直接提供给前端。
4. 真实AI使用 `AGENT_MODE=deepseek` 并填写模型Key、URL与开通的model；地图填写高德Web服务Key。缺Key可先使用local模式验证模拟业务，但不能声称真实AI/道路已通过。
5. 新增 `web` 服务提供构建后的网页、`/api/v1/` 同源业务转发和高德安全代理。填写实际 `PUBLIC_ORIGIN=https://你的域名`；域名需要在高德控制台配置。`VITE_AMAP_JS_KEY` 是构建时注入的公开 JS Key，`AMAP_SECURITY_JSCODE` 是配套的运行时私有安全密钥，`AMAP_WEB_SERVICE_KEY` 用于服务端道路请求。三个值不能互换。
6. 默认 `WEB_HOST=127.0.0.1`、`WEB_PORT=8080`，在主机的 HTTPS 反向代理转发至该地址，保留原始 Host、Origin、Referer。TLS 在上游终止。API 保持 `API_HOST=127.0.0.1`，web 容器通过内部 `http://api:8000` 访问业务后端。若直接接 ELB 私网目标，按实际网络调整 web 绑定地址并限制来源；不要将 RDS/DCS 暴露到公网。HTTPS 证书、域名和真实入口仍由部署负责人配置。
7. Node 服务运行时不依赖 Vite。`/_AMapService` 使用固定高德上游、服务端注入安全密钥；`/_AMapRoad/driving` 继续只供模拟路线贴合展示。网关有单进程共享的地图调用频率与并发限制，多副本需另行配置统一限流和账号配额。它不提供专业车辆导航或持续 GPS 跟踪。

## 先做配置预检

在已安装 backend 依赖的 Python 环境中，从项目根目录执行：

```bash
python backend/scripts/deployment_preflight.py --env-file deploy/huaweicloud/.env --require-ai --require-map --report deployment-preflight.json
```

预检仅输出检查名与结果，不打印配置值，也不开通资源、不调用大模型或道路规划。空模板会失败，这是预期行为。`configuration_valid=true` 只表示配置形态检查通过，不能代替连接、权限、配额及业务验收。

## 启动与升级

在项目根目录执行：

```bash
docker compose -f deploy/huaweicloud/compose.yaml --env-file deploy/huaweicloud/.env config --quiet
docker compose -f deploy/huaweicloud/compose.yaml --env-file deploy/huaweicloud/.env up -d --build --wait
```

升级已有环境前先备份数据库，并停止旧业务进程。迁移容器先执行增量迁移，新API、计算Worker、聊天Worker和维护器随后启动。不要向已有业务库重复seed，不要通过重建库绕过迁移。

前后端 Docker 上下文均排除私有 `.env*`、本地运行目录和依赖/测试产物。安全密钥通过运行时环境传入，不作 Docker 构建参数。只向前端构建传入公开 JS Key；更换 JS Key 需要重新构建 web 镜像。镜像构建和真实云连接须在具备 Docker 与云资源权限的主机验证。

仅当新库需要显式演示数据时执行：

```bash
docker compose -f deploy/huaweicloud/compose.yaml --env-file deploy/huaweicloud/.env exec -T api python -m app.seed
```

实际业务数据导入和真实地图点位确认属于独立步骤。保留 `CLOCK_MODE=SIMULATION` 时仍为仿真业务时钟，真实模型调用与真实地图来源不会把历史仿真订单自动变成真实车队任务。

## 连接验收与证据

分别验证API就绪、数据库迁移、Worker投递、DeepSeek真实调用及真实道路查询。就绪检查不会主动向收费的外部模型/地图发请求。不得把一次READY当作全部外部服务验收。

完成实际域名与 HTTPS 配置后执行：

```bash
python backend/scripts/deployment_preflight.py --env-file deploy/huaweicloud/.env --url https://你的实际域名 --require-ai --require-map --report deployment-runtime.json
docker compose -f deploy/huaweicloud/compose.yaml --env-file deploy/huaweicloud/.env ps
docker compose -f deploy/huaweicloud/compose.yaml --env-file deploy/huaweicloud/.env exec -T worker-chat celery -A app.worker:celery inspect ping --timeout 5
```

`/healthz` 仅表示 web 进程存活；`/api/v1/health` 仅表示 API 存活；`/api/v1/ready` 检查迁移、数据库、Redis及模型配置；`/_AMapService/_status` 仅表示地图代理配置存在。Celery ping 应出现 chat 与 compute 两种 worker，但仍不能证明任务执行成功。维护器须单独核对运行状态及日志。

随后在隔离的演示租户中验证：上报异常、多轮补问、异步分析、生成候选、审批或规则审核、司机接收、路线更新与执行反馈。保留 job_id、incident_id、plan_id 以追踪，不要在报告中保存令牌。仅在可丢弃环境中模拟中断 worker 和恢复，确认同一作业不重复登记、批准或生效；不得直接在团队演示或业务库执行破坏性演练。

前端网关的本机测试：`cd frontend && node --test server/production.test.mjs`。后端配置及恢复测试：在 backend 执行 `python -m pytest tests/test_deployment_preflight.py tests/test_deployment.py tests/test_jobs.py tests/test_chat.py -q`。这些模拟测试不替代真实 Postgres/Redis/Celery 并发和恢复验收。

记录实际资源ID、区域、部署版本、RDS/DCS接入状态、去密钥的调用结果与时间、演示视频和复现步骤。若赛题要求使用CodeArts开发，应保留实际开发/测试任务记录；此仓库不会伪造CodeArts使用记录或云控制台截图。比赛合规以本届官方条款及实际证据为准。
