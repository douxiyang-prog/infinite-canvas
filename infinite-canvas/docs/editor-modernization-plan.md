# Infinite Canvas 剪辑台现代化计划

## 1. 目标

在不替换现有 Infinite Canvas 架构的前提下，将当前 Web 剪辑台升级为兼顾以下场景的专业级工作台：

- AI 生成素材接入
- 本地素材和 CGTeamWork 素材审片
- 多轨粗剪与版本选择
- 实时预览
- 视频、音频、字幕与调色编辑
- 本地 Agent + FFmpeg 导出
- Agent 驱动的剪辑操作

Editroom 只作为产品设计、交互逻辑和媒体处理算法参考，不直接移植其 macOS、SwiftUI、AppKit、AVFoundation、Core Image 或 Metal 代码。

## 2. 当前实现

现有剪辑台入口位于 `web/src/pages/editor/`，已经具备：

- `V1`、`V2`、`V3` 视频轨和 `A1` 音频轨
- 视频预览与时间码显示
- 片段移动、框选、多选、拆分、删除
- 入点、出点和插入空白
- Undo / Redo
- 多时间线与本地工程
- CGTeamWork 项目、集数、镜头、版本接入
- 素材审批、备注和版本提交
- FCP XML 导入与导出
- Agent 操作剪辑台的指令接口
- 通过 Canvas Agent + FFmpeg 导出 MP4 / MOV
- `.icproj` 工程文件

当前主要问题：

- 视觉仍偏管理后台，缺少独立专业剪辑器主题
- Inspector 以只读信息为主，缺少核心剪辑控制
- 轨道高度和片段视觉层次不足
- 视频预览仍部分依赖浏览器原生控件
- 素材、预览、时间线、导出的状态模型不统一
- 当前模型缺少转场、速度、字幕、调色、音频效果等字段
- 导出目前以视频合成为主，尚未完整支持混音与音频效果
- 缺少面向用户和开发者的性能、媒体和导出诊断信息

## 3. Editroom 参考范围

以下内容可作为设计与算法参考：

### 3.1 UI 结构

- 媒体库、预览、Inspector、时间线的主布局
- 独立于通用后台组件的剪辑器主题
- 统一而克制的面板边框、背景和选中态
- 紧凑的专业控制栏
- Inspector 按素材类型展示控制项
- 清晰的时间码、音量、轨道和剪辑状态

### 3.2 交互模型

- Source / Program 分区
- 多选、框选和组操作
- 片段吸附、波纹编辑和转场区域
- 片段效果图标与状态标识
- 播放头拖动和逐帧移动
- 速度曲线和关键帧交互
- 转场、淡入淡出、调色和字幕预览

### 3.3 数据模型

- 转场类型、持续时间和相邻片段借用范围
- 速度曲线与时间线时间、源素材时间的双向映射
- 字幕时间块与字幕样式
- 调色参数、LUT 和效果开关
- 音量、淡入淡出、均衡器和响度数据
- 预览与导出共用的时间线效果描述

### 3.4 性能思路

- 预先计算并缓存 3D LUT
- 缓存已渲染字幕图层
- 裁剪被完全遮挡的底层渲染
- 预加载代理视频、缩略图和波形
- 只在需要时重建时间线合成
- 同一份参数同时驱动预览和最终导出

## 4. 目标架构

### 4.1 浏览器 Web 侧

负责：

- UI 和时间线交互
- 项目状态、撤销重做和工程序列化
- 代理视频播放
- Source / Program 监视器
- Canvas、WebGL 或 WebGPU 实时视频合成
- Web Audio 音频预览
- 字幕、调色和转场的轻量实时预览
- 文件选择、媒体状态和导出进度

建议实现顺序：

1. 使用 HTML Video 读取代理视频。
2. 使用 Canvas 统一绘制多轨画面。
3. 需要多轨调色和混合时升级为 WebGL/WebGPU。
4. 使用 Web Audio API 和 AudioWorklet 处理预览音量、淡化与均衡器。

### 4.2 Canvas Agent 侧

负责：

- Windows 文件系统访问
- FFmpeg 路径检测和进程管理
- 媒体探测和编解码信息读取
- 代理视频生成
- 缩略图和音频波形生成
- 音频解码与峰值分析
- 最终 MP4 / MOV 导出
- FFmpeg 日志、进度和错误汇总
- 媒体缓存统计和清理
- 工程目录选择与写入

### 4.3 交互原则

- 浏览器只管理低延迟预览。
- Agent 不逐帧返回图片。
- Agent 提供代理、波形、缩略图和媒体元数据。
- 导出时浏览器提交完整时间线描述。
- Agent 将同一时间线描述转换为 FFmpeg filter graph。
- 预览和导出共享规范化模型，避免效果参数两套实现。

## 5. 数据模型升级

现有 `TimelineClip` 需要逐步扩展，建议分组管理：

```ts
type TimelineClip = {
    id: string;
    itemId: string;
    track: "V1" | "V2" | "V3" | "A1";
    start: number;
    duration: number;
    inPoint: number;
    label?: string;
    sourcePath?: string;

    speed?: number;
    speedRamp?: SpeedRamp;
    transitionIn?: TimelineTransition;
    fadeIn?: ClipFade;
    fadeOut?: ClipFade;
    transform?: ClipTransform;
    grade?: ClipGrade;
    captions?: CaptionClip[];
    audio?: ClipAudioSettings;
};
```

建议新增模型：

```ts
type TimelineTransition = {
    kind: "dissolve" | "dip-to-black" | "wipe";
    duration: number;
    easing?: "linear" | "smooth";
};

type SpeedRamp = {
    startSpeed: number;
    endSpeed: number;
    inFrom: number;
    inTo: number;
    outFrom: number;
    outTo: number;
};

type ClipGrade = {
    enabled: boolean;
    exposure: number;
    contrast: number;
    saturation: number;
    temperature: number;
    tint: number;
    lutPath?: string;
    lutIntensity: number;
};

type ClipAudioSettings = {
    gainDb: number;
    muted: boolean;
    fadeIn: number;
    fadeOut: number;
    eq?: {
        bass: number;
        mid: number;
        treble: number;
    };
};
```

时间统一使用当前项目的帧数或秒数约定，扩展模型时不要同时混用隐式单位。

## 6. UI 现代化

### 6.1 独立剪辑器主题

为剪辑台建立独立色板，而不是继续复用管理后台的 `stone` 组件风格。

主题要求：

- 深色工作区为默认主题
- 预览背景始终保持纯黑
- 使用低对比边框和清晰层级背景
- 使用少量高饱和强调色表示选中、播放头和入出点
- 视频、音频、字幕和纯色片段使用不同底色
- 支持深色和浅色主题，但片段内容在两种主题下保持可读
- 不在剪辑台业务组件内重复编写全局主题分支

### 6.2 主布局

建议保持五个区域：

1. 左侧媒体库
2. 中央 Source / Program 监视器
3. 右侧 Inspector
4. 下方时间线
5. 顶部全局项目操作栏

Inspector 默认显示“序列”信息；选中片段后切换为片段属性；选中字幕后切换为字幕样式。

### 6.3 预览器

移除浏览器原生视频控制条，统一使用自定义 Transport：

- 播放、暂停
- 前一帧、后一帧
- 跳至入点、跳至出点
- 当前时间码和总时长
- 播放速度
- 画面缩放比例
- 全屏预览
- 代理 / 原片切换
- 安全框、中心线和标题框
- 缓冲、丢帧和离线状态

### 6.4 时间线

第一轮改进：

- 轨道高度从固定紧凑尺寸提升到可配置尺寸
- 视频片段显示连续缩略图条带
- 音频片段显示真实波形
- 片段顶部显示名称、效果状态和源入点
- 增加片段首尾 Trim Handle
- 增加播放头顶部手柄
- 增加吸附线和吸附提示
- 为选中、移动、禁用和离线状态提供不同边框

第二轮改进：

- 转场重叠区域或菱形标识
- 轨道 Mute / Solo / Lock
- 轨道折叠
- 时间线缩略图缩放
- 时间线总览导航条
- 片段速度标签
- 音量自动化曲线
- 字幕轨
- 效果 / 调色状态标识

### 6.5 Inspector

Inspector 按对象动态显示：

- 片段：位置、持续时间、入点、速度、淡化、转场、变换
- 视频片段：调色、LUT、遮罩、混合
- 音频片段：音量、淡化、EQ、声道
- 字幕：文本、字体、字号、颜色、描边、阴影、位置
- 序列：分辨率、帧率、时长、轨道数量和导出设置

每项效果都需要有：

- 开关
- 重置
- 当前参数
- Undo / Redo
- 预览状态

## 7. 功能里程碑

### 第一阶段：UI 重构

目标：只改变界面和交互，不引入破坏现有工程格式的功能。

任务：

- 建立剪辑台主题变量
- 重构顶部项目栏
- 重构 TransportBar
- 拆分 `TimelineClip`、`TrackHeader` 和 `TimelineRuler`
- 将 Inspector 改为对象驱动
- 增加片段状态、缩略图和波形视觉层级
- 统一所有预览控制

验收：

- 现有审片、粗剪、保存、XML 导入导出不回退
- CGTeamWork 与 Agent 操作保持可用
- 深色与浅色主题布局一致
- 常见屏幕宽度下不出现面板遮挡

### 第二阶段：时间线基础能力

任务：

- 片段音量
- 音频、视频淡入淡出
- 片段速度
- 轨道 Mute / Solo / Lock
- 精确吸附
- 波纹删除
- 音频轨实时波形

验收：

- 所有操作进入 Undo / Redo
- `.icproj` 能完整保存参数
- 预览与时间线状态一致
- Agent 指令可读取和修改新参数

### 第三阶段：转场与速度曲线

任务：

- Dissolve
- Dip to Black
- Wipe
- 转场持续时间调整
- Speed Ramp 数据和曲线 UI
- 源时间到时间线时间映射
- 音频变速预览

预览实现：

- Web 侧使用 Canvas/WebGL 混合实现基础效果。
- 导出侧使用 FFmpeg `xfade`、`overlay`、`fade`、`setpts` 和 `atempo`。
- 复杂速度曲线可拆分为小段处理。

验收：

- 预览效果与导出时序一致
- 变速后音频不出现明显爆音
- 拆分、裁剪和移动片段后速度曲线仍有效

### 第四阶段：字幕系统

任务：

- 字幕轨模型
- 字幕时间块
- 文本编辑
- 字体、字号、颜色、描边、阴影
- 自动换行和屏幕边界限制
- 逐字高亮与逐字显示
- SRT / VTT 导入导出

预览实现：

- 使用 DOM Overlay 或 Canvas 渲染。
- 字幕渲染结果按分辨率和样式缓存。

导出实现：

- 可通过 FFmpeg `subtitles`、`drawtext` 或预渲染透明字幕序列实现。
- 中文字体必须使用 Agent 可访问的稳定字体文件。

验收：

- 字幕在不同画幅中不会越界
- 字幕修改可实时预览
- 导出结果与预览位置一致

### 第五阶段：调色

任务：

- 曝光
- 对比度
- 饱和度
- 色温、色调
- 阴影、中间调、高光
- `.cube` LUT 加载
- LUT 强度
- A/B 原片对比
- 效果开关和重置

预览实现：

- WebGL/WebGPU Shader。
- LUT 预加载为纹理或数据表。

导出实现：

- FFmpeg `eq`、`colorbalance`、`lut3d` 和对应滤镜链。

验收：

- 预览与导出的参数映射明确
- 关闭效果时不影响渲染性能
- LUT 缺失时给出明确错误

### 第六阶段：音频混合导出

任务：

- 多轨音频合成
- 每轨和每片段增益
- 淡入淡出
- Mute / Solo
- EQ
- LUFS 响度目标
- True Peak 限制
- 音频与视频同步

导出使用 FFmpeg：

- `amix`
- `volume`
- `afade`
- `equalizer`
- `loudnorm`
- `alimiter`

验收：

- 导出 MP4 / MOV 保留音轨
- 多轨混音顺序可复现
- 没有音频的序列可以显式导出静音视频
- 音频处理失败时返回可读原因

### 第七阶段：高性能预览

任务：

- 代理视频生成
- 视频源缓存
- 缩略图缓存
- 解码与播放性能统计
- 相邻片段预加载
- 被遮挡图层裁剪
- 低分辨率预览模式
- WebCodecs 或 WebGL/WebGPU 合成评估

指标：

- 25 FPS 的 1080p 代理预览可稳定播放
- 拖动播放头时不持续重建整个 DOM
- 长项目滚动不明显卡顿
- 相邻片段切换时尽量不出现黑场
- 切换效果参数不重新读取全部媒体

## 8. Canvas Agent 导出协议

浏览器向 Agent 提交标准化时间线，而不是直接提交 FFmpeg 参数。

```ts
type TimelineExportRequest = {
    name: string;
    width: number;
    height: number;
    fps: number;
    duration: number;
    format: "mp4" | "mov";
    includeAudio: boolean;
    clips: ExportClip[];
    captions: ExportCaption[];
};
```

Agent 负责：

1. 验证请求。
2. 解析本地路径和远程 URL。
3. 下载缺失媒体。
4. 检查时长和轨道有效性。
5. 构造 FFmpeg 输入和 filter graph。
6. 执行导出。
7. 返回结构化进度和日志。
8. 清理临时文件并保留输出缓存。

错误响应至少区分：

- Agent 离线
- FFmpeg 不存在或不兼容
- 媒体文件不存在
- 媒体无法解码
- FFmpeg 参数错误
- 导出磁盘空间不足
- 用户主动取消

## 9. Agent 操作能力

现有剪辑台 Agent 能力需要随模型升级：

- 设置音量和淡化
- 设置片段速度
- 添加转场
- 添加字幕
- 设置调色参数
- Mute / Solo / Lock 轨道
- 查询媒体、缓存和导出状态
- 读取当前选中对象

每条编辑指令必须：

- 可验证
- 可撤销
- 能返回实际修改后的对象
- 不能在失败后产生部分状态
- 使用与人工编辑相同的数据模型和校验

## 10. 调试与诊断

增加剪辑台 Diagnostics 面板，显示：

### 环境

- Canvas Agent 在线状态
- Agent 版本
- FFmpeg 路径和版本
- 当前浏览器
- WebGL / WebGPU / WebCodecs 能力
- Secure Context 状态

### 媒体

- 当前素材路径或存储键
- 媒体类型
- 编码格式
- 分辨率、帧率和时长
- 音频采样率与声道数
- 代理文件状态

### 播放

- 预览分辨率
- 实际 FPS
- 丢帧数
- 视频缓存状态
- 当前音视频时间偏差
- Canvas / GPU 渲染耗时

### 导出

- 最近一次导出参数摘要
- 导出开始时间和耗时
- FFmpeg 阶段
- 最近日志
- 下载完整日志
- 取消导出
- 重试导出

### 缓存

- 代理缓存大小
- 波形缓存大小
- 缩略图缓存大小
- 媒体缓存 TTL
- 清理全部缓存
- 只重建当前素材代理

## 11. 测试策略

### 单元测试

- 帧数与时间转换
- 速度曲线映射
- 转场时间范围
- Trim、Split、Ripple Delete
- 字幕时间归并
- 工程序列化
- FFmpeg filter graph 生成

### 集成测试

- 本地素材导入
- 代理生成
- 多轨播放
- 音频导出
- 转场导出
- 字幕导出
- 带 LUT 导出
- FCP XML 往返
- Agent 指令执行

### 手工验收

- Windows Chrome / Edge
- 720p、1080p 和 4K 源素材
- MP4、MOV 和图片
- 有音频、无音频和多音频轨
- 中文字幕与中文文件路径
- 长时间线与大量片段
- 中断导出、清理缓存和重新导出

## 12. 风险与约束

- 不直接移植 SwiftUI/AppKit/Core Image/Metal。
- 不使用 HTTP 逐帧传图完成实时播放。
- 不让 Canvas Agent 接管普通播放交互。
- 浏览器预览参数必须可以映射到 FFmpeg。
- 新增时间线字段时必须同步项目文件、Agent 接口和 XML 行为。
- 长媒体的原始文件不应未经处理直接下载到浏览器。
- FFmpeg 命令参数必须经过校验，避免路径注入和非法输出路径。
- Agent 对本地文件访问需要明确用户授权边界。
- `.icproj` 尚未稳定时可以直接调整模型，但 Agent 和前端必须保持同一版本。
- UI 重构与媒体核心重构应分批完成，避免一次性改动过大。

## 13. 推荐实施顺序

1. 建立剪辑台独立主题和组件拆分。
2. 重构 Inspector、Transport 与时间线片段样式。
3. 增加片段音量、淡化、速度和轨道控制。
4. 扩展 Agent 导出协议并实现音频导出。
5. 实现转场和基础速度曲线。
6. 实现字幕轨与字幕导出。
7. 实现 WebGL/WebGPU 调色预览和 FFmpeg 调色导出。
8. 增加诊断面板和性能指标。
9. 根据真实长片项目持续优化缓存、预加载和合成性能。

最终目标不是复制 Editroom，而是构建一个更适合 Infinite Canvas 的 Windows Web 工作流：保留 AI 画布、CGTeamWork 和 Agent 的优势，同时具备更专业、连续、可预览和可导出的剪辑体验。

## 14. 当前实施记录

### 14.1 已完成

截至 2026-12-22，已完成的内容包括：

- 在全局样式中建立剪辑台独立主题变量。
- 完成编辑器工作区、面板、监视器和时间线基础容器样式。
- 将 Transport、时间线标尺、轨道头和片段视图拆分为独立组件。
- 统一播放线、入出点、轨道、片段、Trim Handle 和基础波形表现。
- 顶部项目栏显示工程名、当前时间线、保存状态和审片状态。
- Inspector 已改为对象驱动：未选片段时显示序列设置，选中后显示视频/音频片段的时间、素材与效果分区。
- 时间线轨道和片段高度增加。
- 视频/图片片段可异步生成并缓存轻量影片条带；跨域读取失败时保留原片段颜色。
- 深色与浅色主题具备基础主题变量适配。
- 保持现有审片、粗剪、选择、移动、Trim、拆分、删除、Undo / Redo、工程文件和 Agent 接口行为兼容。
- 已通过中英文 key 审计和前端生产构建。

当前状态属于“基础 UI 与组件重构已完成”，不代表完整剪辑功能现代化已经完成。

### 14.2 尚未完成

以下能力仍未开发：

- Inspector 中的位置、时长、入点、音量、速度、淡化等可编辑控件。
- 片段速度模型及预览。
- 音量、视频/音频淡入淡出。
- 轨道 Mute / Solo / Lock。
- 精确吸附、波纹删除和吸附反馈。
- 连续缩略图、真实音频波形生成与缓存。
- 轨道高度配置、轨道折叠和时间线总览导航条。
- 转场、速度曲线、字幕轨及字幕样式。
- 音频混音、EQ、LUFS 和 True Peak。
- WebGL / WebGPU / WebCodecs 高性能预览。
- Diagnostics、媒体探测、缓存统计和性能指标。
- `.icproj`、FCP XML、Agent 接令和 FFmpeg 导出协议对上述新字段的支持。

### 14.3 当前暂缓

经确认，调色模块暂不实施，后续不要主动修改：

- 曝光、对比度、饱和度、色温和色调。
- 阴影、中间调和高光。
- `.cube` LUT 加载与 LUT 强度。
- WebGL / WebGPU 调色 Shader。
- FFmpeg `eq`、`colorbalance`、`lut3d` 调色导出。

### 14.4 下一阶段建议

下一阶段优先实现能实际操作的基础剪辑属性：

1. 增加 `speed`、音量、淡入淡出等兼容旧工程的可选字段。
2. 更新 `.icproj` 编解码和 Agent 状态接口。
3. 在 Inspector 提供可编辑控件，并接入 Undo / Redo。
4. 实现速度、音量和淡化的预览行为。
5. 同步扩展 FFmpeg 导出参数，先保障音视频结果可用。
6. 再加入轨道 Mute / Solo / Lock、精确吸附和波纹删除。
