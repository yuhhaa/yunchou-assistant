# 高德地图正式接入说明

配置交接更新于 2026-12-05。保留原 Vue 3 / TypeScript / Vite、JWT、角色权限、聊天、JOB、审批与回执。

## 安装与官方依据

项目使用 `@amap/amap-jsapi-loader@1.0.1` 异步加载 **JS API 2.0**，默认使用 `amap://styles/normal` 标准浅色底图，加载 `AMap.Scale` 和 `AMap.MoveAnimation`。缩放和回到路线由共用工具栏实现，SDK Promise 在同一个浏览器页面内共用。

核对的官方资料：

- https://developer.amap.com/api/javascript-api-v2/guide/abc/amap-vue （页面更新时间 2025-04-27）
- https://developer.amap.com/api/javascript-api-v2/guide/abc/jscode （2025-06-18）
- https://developer.amap.com/api/javascript-api-v2/guide/services/navigation （2024-07-05）
- https://lbs.amap.com/pages/base_service_price （账户类型、服务类别和月配额说明；实际以控制台为准）

Vue 教程中的浏览器明文安全密钥示例未采用。安全文档要求在 SDK 加载前设置 serviceHost，并保留固定的 `/_AMapService` 路径；本项目使用同源绝对地址，不加尾斜线。

## 本机配置

在 `frontend/.env.local` 填写高德控制台的 **Web 端 JS API Key**，并保留固定代理路径。

```dotenv
VITE_AMAP_JS_KEY=
VITE_AMAP_SERVICE_HOST=/_AMapService
```

在 `frontend/.env.amap-server.local` 填写同一条 Web Key 对应的 **securityJsCode**。

```dotenv
AMAP_SECURITY_JSCODE=
```

队友首次配置可分别复制 `.env.example` 和 `.env.amap-server.example`，已有本地文件时直接补充对应字段。两份 `.local` 文件均在 Git 忽略范围内。Node 仅在启动 Vite 开发服务时加载专用私有文件，构建时跳过它。安全密钥使用服务端变量 `AMAP_SECURITY_JSCODE`，不要加 `VITE_` 前缀。

本机直接连高德时留空 `AMAP_PROXY_TARGET`。它仅用于可选的团队专用高德安全代理，例如 `https://maps-proxy.example.com`，接受无用户名、密码、路径或查询的 HTTPS 源站。此模式由团队代理持有安全密钥。配送业务后端（含临时隧道）只通过 `API_PROXY_TARGET` 配置，默认 `http://127.0.0.1:8000`。开发服务会拒绝两个目标使用相同的主机地址。

```powershell
npm ci
npm run dev -- --port 5175 --strictPort
```

在 `frontend` 目录运行这些命令。填好或修改配置后，先用 Ctrl+C 停掉旧进程，再重新运行开发命令。从 `http://127.0.0.1:5175` 进入页面，并在高德控制台核对实际使用的开发域名和生产域名。

本工作区已准备空白模板，当前这组凭据的真实鉴权和瓦片验证待填写后进行。

## 本地安全代理

`server/amapProxy.ts` 是仅开发环境的 Vite 中间件，服务监听 `127.0.0.1`，代理拒绝非回环来源。

- `GET /_AMapService/_status`：只返回 `{configured, mode}`，无 Key 或安全密钥。客户端先检查此探针，再下载 SDK；配置存在不等于高德鉴权或地图瓦片已成功。
- `/v4/map/styles` 对应固定 `https://webapi.amap.com/v4/map/styles`。
- 其余仅允许 `/v3/`、`/v4/`、`/v5/` API 路径族中由字母、数字、下划线、连字符和斜线组成的路径，对应固定 `https://restapi.amap.com`。
- 仅 GET；拒绝客户端 jscode、路径穿越和编码分隔符，不接受任意目标 URL，不跟随上游重定向。
- 安全密钥只追加在服务器向高德发起的请求中；不转发业务 JWT、Cookie、Authorization，不输出请求 URL 或原始错误；屏蔽包含安全密钥的上游响应，限制响应体大小与超时。
- 该中间件不是 FastAPI 新接口，也不是生产服务；没有修改队友后端。

## 生产部署

仓库已有 `frontend/Dockerfile` 和 `server/production.mjs`。使用该网关时，在构建阶段提供公开的 `VITE_AMAP_JS_KEY`（Docker 已固定 `VITE_AMAP_SERVICE_HOST=/_AMapService`），在运行阶段从私有部署配置注入 `AMAP_SECURITY_JSCODE`。把 `PUBLIC_ORIGIN` 设为浏览器实际访问的 HTTPS 源站，入口代理保留该域名的 Host，业务上游用独立的 `API_UPSTREAM`。部署步骤见 [华为云部署说明](../../deploy/huaweicloud/README.md)。

如果使用纯静态托管，自行提供同源 `/_AMapService` 和 `/_AMapService/_status`（配置就绪时返回 `{"configured":true}`）。`vite preview` 只预览静态构建。缺少探针时，页面会提示地图鉴权未配置。

按官方安全文档部署两个上游映射，私有凭据由服务器配置系统/部署流程注入。Nginx 配置的核心关系如下，**仅为待运维补全并验证的模板**：

```nginx
# 此变量由服务器私有配置渲染，不能出现在前端文件中。
set $amap_jscode "__SERVER_RENDERED_SECRET__";
location = /_AMapService/_status {
  default_type application/json;
  add_header Cache-Control no-store;
  return 200 '{"configured":true}'; # 只能在配置与上游已核验后启用
}
location = /_AMapService/v4/map/styles {
  if ($request_method != GET) { return 405; }
  if ($arg_jscode != "") { return 400; }
  proxy_set_header Cookie "";
  proxy_set_header Authorization "";
  proxy_ssl_server_name on;
  set $args "$args&jscode=$amap_jscode";
  proxy_pass https://webapi.amap.com/v4/map/styles;
}
location ~ ^/_AMapService/(?<amap_path>v[345]/[a-zA-Z0-9_/-]+)$ {
  if ($request_method != GET) { return 405; }
  if ($arg_jscode != "") { return 400; }
  proxy_set_header Cookie "";
  proxy_set_header Authorization "";
  proxy_ssl_server_name on;
  # 变量形式的 proxy_pass 需配置团队受信任的 DNS resolver。
  proxy_pass https://restapi.amap.com/$amap_path?$args&jscode=$amap_jscode;
}
location /_AMapService/ { return 404; }
```

上线前需要补充路径规范化、限流、超时、响应大小限制与错误脱敏，不向浏览器转发上游 Location；访问与错误日志不得记录带 jscode 的上游 URL，不把上游响应中的安全密钥回传。生产模板未在本次部署或验收。

## 组件与数据边界

| 文件 | 职责 |
| --- | --- |
| `src/services/maps/amapLoader.ts` | 公开配置检查、代理探针、加载前 serviceHost、安全错误、共享 SDK Promise |
| `src/components/maps/AmapMap.vue` | 地图实例、销毁、可见性/尺寸观察、视野稳定、信息窗、重试 |
| `src/components/maps/MapView.vue` | 双端共用容器、候选状态、业务详情、展开与键盘焦点 |
| `src/components/maps/MapToolbar.vue` | 缩放、回到当前路线 |
| `src/components/maps/mapMarkers.ts` | 安全 DOM Marker 与信息卡，不拼接业务 HTML |
| `src/components/maps/routeLayers.ts` | 深绿当前线、灰蓝原计划、橙色候选，道路几何与白色外描边 |
| `src/services/maps/mapDataAdapter.ts` | GCJ-02、来源/时间、授权范围、快照/路线/方案版本、停靠序列检查 |
| `server/amapProxy.ts` | 服务端开发安全代理 |
| `src/components/maps/amap.css` | 标准底图外的业务面板、双端与三栏工作台布局 |

2026-11-04 最新 OpenAPI 仍为 1.0，现有 **35 个路径**。已新增 /map/demo、地图状态/节点/道路能力及分页会话历史。src/services/maps/wuhanAdapter.ts 将新版 points/routes 转成独立 MapModel；src/composables/useDeliveryMaps.ts 管理 JWT 数据读取、作用域、取消与候选过期。

地图优先采用 data.center；无业务数据时使用武汉公开演示视野 [114.3,30.59]，不代表真实车队位置。武汉模拟仓库和配送点来自交付包响应，持续注明 SIMULATION；SCHEMATIC 使用虚线，ROAD 使用实线，不把 null 距离或时长变成零。不显示虚构车辆位置，不调用浏览器定位。

实际 plan_id 与 vehicle_id 同时传给候选 /map/demo，校验 plan_version/route_revision/站点顺序。409清除旧预览并刷新业务对象；只有后端ACTIVE才重新作为当前路线读取。地图不改变算法ETA、迟到与硬约束。没有自动调用 Driving/TruckDriving 或道路刷新，真实道路服务尚未验收。

登录页可显式选择“武汉配送演示”，坐标来自交付包，任务与计算是独立本地规则，绝非实时API结果。旧演示入口保留。当前本机业务后端拒绝连接，交付临时域名DNS失败，不静默回退Mock。

## 验证与截图

填入这组凭据并重新启动 Vite 后，按以下顺序验收。

1. 打开 `http://127.0.0.1:5175/_AMapService/_status`，预期为 `configured: true` 和 `mode: "local-development"`。它只检查配置就绪。
2. 在登录页选择「武汉配送演示」，分别以司机和调度员进入。司机地图核对仓库、本车配送点和路线。调度员在「异常工作台」核对武汉车队点线，生成恢复候选后在「恢复方案」切换候选，核对原线和候选线。确认底图道路、地名和高德标识可见，拖动和缩放有效。武汉样例采用 GCJ02 坐标，路线标识为 `SCHEMATIC` 示意路线。
3. 在浏览器网络面板核实 `webapi.amap.com/maps`、瓦片响应和同源 `/_AMapService/` 请求，并在控制台检查鉴权、来源限制或代理错误。分享结果时只记录状态和错误码。
4. 完成类型检查和生产构建后，用已填写的 `AMAP_SECURITY_JSCODE` 对整个 `dist/` 执行精确字符串扫描。公开 Web Key 会随前端构建提供给 SDK。

```powershell
npm run typecheck
npm run build
npm test
node scripts/verify-amap.mjs
```

在 `frontend` 目录使用 PowerShell 扫描构建产物。命令只输出检查结论。

```powershell
@'
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const secret = process.env.AMAP_SECURITY_JSCODE?.trim();
if (!secret) throw new Error("请先填写 AMAP_SECURITY_JSCODE");
const files = readdirSync("dist", { recursive: true, withFileTypes: true });
const leaked = files.some((file) =>
  file.isFile() && readFileSync(join(file.parentPath, file.name)).includes(secret)
);
console.log(leaked ? "构建产物命中安全密钥" : "构建产物未命中安全密钥");
if (leaked) process.exitCode = 1;
'@ | node --env-file=.env.amap-server.local --input-type=module
```

业务回归阻止外部 SDK 请求，以保证稳定并控制用量；地图加载成功路径使用标明 TEST DOUBLE 的隔离 SDK 替身。`scripts/verify-amap.mjs` 则完全不拦截 SDK 或网络，用真实浏览器检查 1600、1440、1280、768、390px 的司机、调度、方案页面，截图到 `screenshots/wuhan-20261104/`，网络与交互摘要到 `runtime-verification.json`。该文件不记录查询参数或凭据。两类验证不能互相替代。

2026-11-06 的历史探测曾观察到 SDK `/maps`、道路/建筑/POI protobuf 瓦片和图标请求返回 200。本次配置以当前凭据和域名的浏览器结果单独验收。

2026-12-05 的本机检查通过了 TypeScript、生产构建、Vite 代理冒烟和 7 项生产网关测试。带测试值的构建产物包含公开 Web Key，扫描 679 个文件未命中测试安全密钥。两套地图浏览器用例合计 17 项通过，1280px 调度页面的订单按钮被流程区域遮挡，关闭项目高德代理后仍可独立复现。真实 SDK、瓦片、鉴权和生产域名待填写凭据后联调。

## 服务用量与权限

用拥有该应用的账号登录 https://console.amap.com/ ，在应用管理找到“运筹助手”及对应 Web Key；到用量详情/配额、账单和服务权限页面核对 JS 地图初始化、路径规划等服务的调用量、剩余额度、QPS 和告警。具体菜单与额度以当前账号控制台显示为准。

官方旧流量限制页面与现行计费页口径可能不同，不能直接套用旧日配额。个人认证、企业认证及许可状态影响月配额与权限。本次没有读取账号控制台，不能确认你的剩余额度或货车服务权限。浏览器只验证地图初始化和基础操作，没有用 Driving 替代后端算法，也没有自动批量请求规划。未来如启用道路预览，应由用户主动触发，对相同坐标序列、路线/方案版本做会话级去重，并单列高德来源与计算时间。

## 当前验证与边界（2026-11-06）

详见 [验证记录](../VALIDATION.md) 与 本地团队对接资料（不随Web仓库上传）。当前真实浏览器截图位于 screenshots/wuhan-20261104/；旧 screenshots/amap/ 仅记录没有业务点位时的历史底图状态，不作为新版验收。

自动化使用显式受控API与SDK替身；实际截图脚本不拦截地图SDK或瓦片。底图加载成功、武汉模拟点线正常，不代表业务后端、真实GPS、真实道路、真实DeepSeek或生产代理已验收。

本轮未修改真实凭据，没有提交或Push。
