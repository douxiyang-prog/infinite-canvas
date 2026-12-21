# HappyWan 接入 New API（Canvas 视频生成）

HappyWan 走千问AI平台的 DashScope 兼容异步视频接口，不是 OpenAI 原生接口。这里用一个**独立的 New API 任务插件**把它包装成 `POST /v1/videos` + `GET /v1/videos/:id`，Canvas 现有视频调用链不用改，也不会动到 `volcplan`（Agent Plan）的插件和渠道。

## 文件

| 文件 | 用途 |
| --- | --- |
| `plugin.js` | 上传到 New API 的任务插件源码，支持 `happywan` 和 `happywan-prime` |
| `canvas-model-script.js` | 可选：粘贴到 Canvas 模型「调用脚本」，用于参考视频/音频和视频编辑/延长 |

## 上游接口

- Base URL：`https://maas.qianwenaiapi.com`（如果填成 `.../api/v1` 也能识别，插件会去掉重复的 `/api/v1`）
- 创建任务：`POST /api/v1/services/aigc/video-generation/video-synthesis`
  - Header：`Authorization: Bearer <API Key>`、`X-DashScope-Async: enable`
- 查询任务：`GET /api/v1/tasks/{task_id}`
- 模型：`happywan`（标准版）、`happywan-prime`（优速版）
- 输出：480P / 720P / 1080P，2–45 秒，`duration=-1` 为智能时长
- 成功结果：`output.video_url`（有效期 24 小时）

## 前置条件

- 千问AI平台账号已开通 `happywan`（以及需要的 `happywan-prime`），账户余额充足；
- New API 版本支持任务插件（你现在使用 `volcplan`，说明已经支持）；
- 如要参考视频/音频，Canvas 服务端已配置 `CANVAS_PUBLIC_BASE_URL`。

## 一、上传 New API 插件

1. 用 root 登录本地 New API。
2. 打开左侧「任务插件」（地址通常是 `/task-plugins`），点「上传插件」。
3. 选择 [plugin.js](plugin.js) 文件，或直接粘贴源码；备注填 `happywan`，上传。
4. 上传后按页面提示**激活**该版本。启用后插件列表里才会出现 `HappyWan`。
5. 如果本地 New API 根本没有「任务插件」页面或上传入口，说明版本太旧，需要升级到支持任务插件的版本（你线上 `volcplan` 能用的那个版本）。
6. 如果页面不可用，也可以调用 `POST /api/plugin/task`：

   ```json
   {"source": "<plugin.js 文件内容>", "remark": "happywan"}
   ```

   上传后仍需在任务插件页面启用/激活该版本。

插件只声明 `happywan` / `happywan-prime` 两个模型和 `openai_video` 协议，不声明任何原生路由，不会和 `volcplan` 的路由、模型或计费表达式冲突。

## 二、新建 New API 渠道

在 New API「渠道」里**新增**一个渠道（不要改现有 Agent Plan 渠道）：

| 字段 | 值 |
| --- | --- |
| 类型 | `Task Plugin`（类型 61） |
| 绑定插件 | `happywan` |
| Base URL | `https://maas.qianwenaiapi.com` |
| 密钥 | 千问AI平台 API Key（`sk-...`） |
| 模型 | `happywan`、`happywan-prime`（手动添加） |
| 分组 | 按你现有 Canvas 用户的分组设置 |

保存并启用。此时 New API 已经有：

- `POST /v1/videos`：接受 OpenAI Video 的 JSON 或 multipart 请求
- `GET /v1/videos/:task_id`：查询状态
- `GET /v1/videos/:task_id/content`：代理下载视频（Canvas 会用这个地址）

## 三、配置模型计费

在 New API 的「模型价格」里给这两个模型保存任务插件表达式（`happywan::happywan`、`happywan::happywan-prime`）。任务表达式返回的是 **USD/次**，不是每百万 token。

下面按截图里的 CNY/秒 价格、汇率 `7.3` 写；如果后台的 `usd_exchange_rate` 不是 7.3，把 `/ 7.3` 换成实际汇率。

### happywan（输入=输出）

```text
u("resolution") == "1080P"
  ? tier("1080P", u("seconds") * 1.2 / 7.3)
  : u("resolution") == "720P"
    ? tier("720P", u("seconds") * 0.6 / 7.3)
    : tier("480P", u("seconds") * 0.3 / 7.3)
```

### happywan-prime（输入、输出分开计费）

```text
u("resolution") == "1080P"
  ? tier("1080P", u("input_seconds") * 1.08 / 7.3 + u("output_seconds") * 1.8 / 7.3)
  : u("resolution") == "720P"
    ? tier("720P", u("input_seconds") * 0.54 / 7.3 + u("output_seconds") * 0.9 / 7.3)
    : tier("480P", u("input_seconds") * 0.27 / 7.3 + u("output_seconds") * 0.45 / 7.3)
```

说明：

- 汇率以 New API 后台 `/api/status` 返回的 `usd_exchange_rate` 为准；不是 7.3 就替换表达式里的 `/ 7.3`。
- 插件在提交时按「输出时长 + 参考视频最坏 45 秒输入」预扣，任务完成后按上游 `usage.input_video_duration` / `output_video_duration` 结算，差额会退回。
- Canvas 的费用预估目前只传 `seconds`（输出秒数）。因此 `happywan-prime` 的分段表达式在 Canvas 里可能显示“无法预估”，但实际扣费仍按完整表达式结算。想要 Canvas 也显示预估，可以后续给 Canvas 的 `buildVideoBillingUsage` 补 `input_seconds`，或先用 `u("seconds")` 的简化表达式。
- 如果只想要简单按秒计费，`happywan-prime` 也可以用 `u("seconds") * <输出单价>`；参考视频的输入秒数会按输出单价计，略高。
- 表达式要保存为该插件模型的 **provider override**（`happywan::happywan` / `happywan::happywan-prime`），不要只写模型级表达式：模型级表达式还可能被其他声明了同名模型的插件继承，`input_seconds` 等字段在那些插件里不一定存在。

## 四、Canvas 配置

在 Canvas 的「设置 → 渠道」里**新增一个渠道**（或使用现有指向 New API 的渠道，但新增最安全）：

| 字段 | 值 |
| --- | --- |
| 协议 | `OpenAI` |
| 接口地址 | New API 地址，例如 `http://192.168.1.68:3001` |
| API Key | New API 令牌（`sk-...`） |
| 模型 | `happywan`、`happywan-prime` |
| 能力 | 视频 |

保存后在画布视频节点或视频工作台选择这两个模型即可。Canvas 会把它们识别为视频模型（名称包含 `wan`），并使用现有的 OpenAI Video 请求链路。

### 能直接用的能力

不粘贴脚本时，插件也支持：

- 文生视频
- 首帧 / 尾帧 / 首尾帧
- 参考图片（Canvas 上传的图片会以 Base64 data URL 传给 HappyWan）
- 参考音频（同样以 data URL 传给 HappyWan）

### 参考视频 / 视频编辑 / 视频延长

HappyWan 的参考视频**不接受 Base64**，只接受公网 HTTP(S) URL。Canvas 默认把参考视频当文件上传，插件无法把文件转成公网 URL，会返回明确错误。

两种解决办法：

1. **推荐（不用重新构建 Canvas）**：把 [canvas-model-script.js](canvas-model-script.js) 粘到 Canvas 渠道里 `happywan` / `happywan-prime` 模型的「调用脚本」。脚本会先把参考视频/音频上传到 Canvas 公共文件存储，再按公网 URL 提交。
   - 需要 Canvas 服务端已配置 `CANVAS_PUBLIC_BASE_URL`，并保证千问AI平台能访问该地址（参考视频本来就依赖这个配置）。
   - 脚本仍走 New API 的 `/v1/videos`，计费、鉴权、日志都在 New API。
2. 直接调用 New API 的 multipart 接口并传 `video_url` 字段（插件支持），适合脚本/命令行。

## 五、验证

先在 New API 侧用 Canvas 的同一套 multipart 字段测试：

```bash
curl -X POST "http://192.168.1.68:3001/v1/videos" \
  -H "Authorization: Bearer sk-你的NewAPI令牌" \
  -F "model=happywan" \
  -F "prompt=清晨，一只小猫在木桌上伸懒腰，镜头缓缓推进。" \
  -F "seconds=5" \
  -F "size=1280x720" \
  -F "ratio=16:9" \
  -F "resolution_name=720p" \
  -F "generate_audio=true" \
  -F "watermark=false"
```

拿到 `id` 后：

```bash
curl "http://192.168.1.68:3001/v1/videos/<id>" -H "Authorization: Bearer sk-你的NewAPI令牌"
curl "http://192.168.1.68:3001/v1/videos/<id>/content" -H "Authorization: Bearer sk-你的NewAPI令牌" -o out.mp4
```

然后到 Canvas 里用同一个模型生成一次，确认任务状态、进度、费用和成片保存都正常。

## 六、为什么不会破坏现有 Agent Plan

- 新插件 key 是 `happywan`，与 `volcplan` 无关；
- 新渠道单独创建，绑定 `happywan`，不改现有 `volcplan` 渠道；
- 模型名 `happywan` / `happywan-prime` 与 Seedance 系列不冲突；
- 只有把 `happywan` 渠道绑定到 Canvas 新渠道后，Canvas 才会调用它；现有 Agent Plan 模型仍走原来的渠道和脚本。

## 七、已知限制

- Canvas 视频时长上限目前是 30 秒，HappyWan 支持 45 秒；要出 45 秒需要在 Canvas 调整上限或直接用 API。
- Canvas 的「自动时长」目前只对 Seedance 开放；HappyWan 的 `duration=-1` 可以通过 API 使用，但 Canvas 界面仍按固定秒数提交。
- HappyWan 结果 URL 只有 24 小时有效；Canvas 生成后会转存到自己的文件存储，New API 的 content 接口也会在生成后代理下载。
- 参考视频/音频的时长和大小限制由上游校验：视频 ≤10 段、总时长 ≤45 秒、单文件 ≤200 MB；音频 ≤10 段、总时长 ≤45 秒、单文件 ≤15 MB。

## 八、已验证与未验证

已在本地用 Node 模拟验证：

- Canvas 默认 multipart 的文生视频、首尾帧、参考图、参考音频请求；
- Canvas/Seedance 风格的 `metadata.content` 公网 URL 请求；
- DashScope 原生 JSON 请求；
- 任务创建/查询/失败/成功解析、artifact 下载、计费 facts 和预扣/结算字段。

未连接你的 New API 服务器做真实上游调用，因为需要千问AI平台 API Key 和 New API 管理权限。上传插件后建议先用上面的 curl 或 Canvas 生成一次 5 秒 720P 视频确认链路。

## 九、上游参考

- HappyWan 指南：<https://platform.qianwenai.com/docs/developer-guides/video-generation/happywan-guide>
- 创建任务 API：<https://platform.qianwenai.com/docs/api-reference/video-generation/happywan-video/create-task>
- 查询任务 API：<https://platform.qianwenai.com/docs/api-reference/video-generation/happywan-video/query-result>
- New API 任务插件 API：`pluginkit/v1.md`（New API 源码）
