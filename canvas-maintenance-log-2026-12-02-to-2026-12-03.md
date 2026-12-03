# Canvas 故障处理与部署记录

记录时间：2026-12-03  
涉及服务器：`192.168.1.68`、`192.168.1.69`  
涉及服务：Infinite Canvas、New API、Docker、火山 Agent Plan

## 一、故障现象

- Canvas 普通生图间歇性显示：
  - `Failed to fetch`
  - `HTTP 500: do request failed: upstream error`
- 请求 ID 由 New API 生成，说明 Canvas 请求已经到达 New API。
- New API 日志显示：
  - `lookup ark.cn-beijing.volces.com on 127.0.0.11:53: server misbehaving`
  - 解析到不可达 IPv6，报 `network is unreachable`
- Agent Plan 返回的火山 TOS 图片未开启 CORS，浏览器直接下载会报 `Failed to fetch`。

## 二、Docker DNS 修复

### `.68`

修改 `/etc/docker/daemon.json`，保留镜像加速器并增加：

```json
{
  "dns": ["202.106.0.20", "223.5.5.5"],
  "ipv6": false
}
```

执行：

```bash
sudo systemctl daemon-reload
sudo systemctl restart docker
```

验证结果：

```text
ExtServers: [202.106.0.20 223.5.5.5]
```

### `.69`

`.69` 最初未修改 Docker DNS，容器仍转发到 `127.0.0.53`。随后使用相同配置修复：

```json
{
  "dns": ["202.106.0.20", "223.5.5.5"],
  "ipv6": false,
  "registry-mirrors": [
    "https://docker.m.daocloud.io",
    "https://docker.1ms.run",
    "https://dockerproxy.net"
  ]
}
```

执行：

```bash
sudo systemctl daemon-reload
sudo systemctl restart docker
```

验证结果：

```text
ExtServers: [202.106.0.20 223.5.5.5]
```

## 三、网络验证

已验证：

- `.69` Canvas API 容器访问 `.68:3001/api/status` 返回 `200`
- 火山 Ark 无鉴权请求返回 `401 Unauthorized`
- Baidu ICMP：5/5 响应
- 花生壳：`ONLINE`
- Agent Plan 修复后曾连续 3 次生图成功，均返回 `200` 和 Base64

## 四、TOS CORS 与 Base64

- 火山结果 TOS 存储桶未开启 CORS，浏览器直接下载结果 URL 会报 `Failed to fetch`。
- 本地 `canvas-proxy` 已验证可以转发图片并返回：

```text
Access-Control-Allow-Origin: *
```

- New API DNS 恢复后也可以同时返回 `b64_json`，Canvas 会优先使用 Base64，避免 TOS 跨域下载。

## 五、Canvas 代码改动

### 1. 图层拆分

- 保留并恢复图层拆分功能和图片节点入口。
- 增加“强制 1K 分层”开关：
  - 关闭：沿用全局 1K/2K 自动判断
  - 开启：本次分层请求固定发送 `"size": "1K"`
  - 不强制 `1:1`，最终比例由参考图和上游模型决定
  - 分层预设会保存该开关

### 2. 网络诊断

新增“配置 → 网络诊断”，检查：

- Canvas `/api/health`
- New API `/api/status`
- 模型接口和 Key
- 本地代理
- 可选结果图片 URL

显示 HTTP 状态、耗时、New API 请求 ID 和详细错误。

### 3. 渠道排序

- 渠道列表支持“余额排序”和“手动排序”。
- 余额排序规则：
  - 无限额度优先
  - 其余按剩余余额降序
  - 查询失败或无余额数据的渠道放最后
- 手动排序支持拖动渠道卡片，并持久化到配置。

### 4. 生图费用估算

- 5.5 输出档位恢复为官方像素面积规则：
  - `≤ 2.61M` 像素：低档
  - `2.61M ～ 4.63M` 像素：高档
- `2048x1152` 实测返回仍为 `2048x1152`，像素数 `2,359,296`，属于低档。
- 已确认 Canvas 没有修改生图 JSON 中的分辨率。

## 六、New API 5.5 计费策略

已决定方案 B：

```text
所有输出：115 AFP / ¥0.23 每张
所有输入图：25 AFP / ¥0.05 每张
没有首张输入免费
不区分尺寸、普通出图和图层拆分
```

对应表达式：

```text
tier(
  "base",
  (u("images_up_to_1_5k") + u("images_above_1_5k")) * 0.0315068493
  + u("input_images") * 0.0068493151
)
```

注意：此项需要在 New API 管理后台确认已保存。原表达式中使用 `max(input_images - 1, 0)` 的版本会把首张输入图免单，不符合方案 B。

## 七、构建与部署

### 镜像层数问题

- `.69` 旧 `infinite-canvas:latest` 有 499 层，继续叠加触发 overlayfs 上限：

```text
mount source \"overlay\" ... invalid argument
```

- 安装 `docker-buildx` 后，改用源码包和 BuildKit 重新构建。
- 新镜像从 `nginx:1.27-alpine`、`oven/bun:1.3.13` 构建，不再叠加 499 层旧链。
- 修复后 `.68`、`.69` 的 `infinite-canvas:latest` 均为 25 层。

### 部署包

`.68` source：

```text
canvas-build-src-20261203-134255-force-1k-layer-split-source.tar.gz
SHA256: 54F575613F0D469B8CDFCB790367E889FD0A71183CEFC7080AEF5D809700549D
```

`.69` offline：

```text
canvas-build-src-20261203-134255-force-1k-layer-split-69-offline.tar.gz
SHA256: D4EF882E94FB44206604498811C93F2B0DAA910F5E824C354FBD4E43DAC5E27F
```

最终 `.69` 因旧离线 Dockerfile 会叠加 499 层，实际使用 source 包构建。

### 部署结果

`.69` 更新日志确认：

```text
本机健康检查通过
公网健康检查通过
签名文件接口检查通过
更新完成
```

回滚镜像：

```text
ghcr.io/douxiyang-prog/infinite-canvas:backup-20261203-140546
ghcr.io/douxiyang-prog/infinite-canvas-api:backup-20261203-140546
```

`.68` 最终验证：

- `infinite-canvas`、`infinite-canvas-api`、`new-api` 均为 `Up`
- `/api/health` 返回 `{"ok":true}`
- 镜像层数 25

两台线上前端资源均验证包含：

```text
layerSplitForce1K
config.diagnostics
channelOrderMode
```

## 八、备份和磁盘清理

### `.69`

- 删除超过最近 100 个备份的旧标签。

### `.68`

- 原有 184 个备份标签。
- 删除 84 个旧备份，保留最新 100 个。
- 删除两个已停止的旧容器。
- 清理悬空镜像。
- 清理后无停止容器、无 dangling 镜像、无构建缓存。
- 镜像占用从约 `77.53GB` 降到 `3.268GB`，释放约 `74GB`。

## 九、当前状态

- `.68` Canvas 正常
- `.69` Canvas 正常
- New API 正常
- Docker DNS 已统一
- 花生壳在线
- 最新前端已包含分层、1K 开关、诊断和渠道排序
- 当前只保留最新 100 个 Canvas/API 备份标签
- 没有停止容器、悬空镜像或构建缓存

## 十、待确认事项

1. 在 New API 后台确认 5.5 定价表达式已切换为方案 B。
2. 浏览器强制刷新 `Ctrl + F5`，实际检查所有新功能。
3. 测试期间使用过的 New API Key 建议轮换。
4. 后续 `.69` 优先使用源码包构建，或先改造 `Dockerfile.69`，避免再次基于大量历史层的 `latest` 构建。
