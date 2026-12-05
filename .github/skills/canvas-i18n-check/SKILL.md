---
name: canvas-i18n-check
description: 'Use after adding or changing UI copy in infinite-canvas, or when asked to check Chinese/English coverage, find untranslated buttons/tooltips/placeholders/messages, verify i18n keys, or audit hardcoded Chinese. Runs a key-coverage audit and a hardcoded-string scan, explains what must stay Chinese, fixes missing translations, and verifies the build.'
---

# Canvas 中英文国际化检查与修复

## 适用范围

- 仅用于本工作区的 `infinite-canvas` 前端（`infinite-canvas/web/src`）。
- 适用于新增/修改界面文案后，或用户反馈“中英文切换不完整”“按钮提示还是中文”等情况。
- 用户明确说某个模块先不动时（当前默认：**CGTW 相关页面与组件先不动**），遵循该范围。
- 这是检查与修复流程，不代替 [canvas-manual-upgrade](../canvas-manual-upgrade/SKILL.md) 的打包交付；修完后仍按该 skill 构建、打包并给出上传/更新命令。

## 核心认知

1. **翻译文件完整 ≠ 界面已国际化。** 先跑 key 审计，确认 `zh-CN.ts` 与 `en-US.ts` 是否对称；真正的问题通常是组件里写死中文、没有走 `t()`。
2. 中英文切换由 `web/src/i18n/index.ts` 的 i18next 实例负责：`changeAppLocale()` 写入 localStorage 并调用 `i18n.changeLanguage()`；只有经过 `t()` 的文案才会即时切换。
3. 不要为了“看起来是英文”而翻译以下内容：
   - 发送给模型的提示词/指令正文（例如 Agent 的素材引用说明）
   - 内部状态标记、正则匹配、协议字段、日志关键字（例如 WebDAV 的 stage 字符串、Agent 的状态判断）
   - 服务端返回的错误消息
   - 语言名称本身（`locale.zhCN: "简体中文"`）
4. 内置预设名称按稳定 ID 动态翻译（`promptPresetDisplayName()`），不要把翻译后的名字持久化进数据。

## 路径

- 源码：`infinite-canvas/web/src`
- 翻译：`infinite-canvas/web/src/i18n/locales/zh-CN.ts`、`en-US.ts`
- 本 skill 脚本：`.github/skills/canvas-i18n-check/scripts/`
  - `i18n-audit.mjs`：扫描代码中的 `t()` 静态 key，对比中英文 key 集合，检查缺失与单边 key，并列出动态模板 key
  - `scan-hardcoded.mjs`：扫描未走 `t()` 的中文，按属性/提示/JSX/数据分类；默认排除 CGTW 与演示页

## 操作步骤

1. **跑 key 审计**

   ```bash
   node .github/skills/canvas-i18n-check/scripts/i18n-audit.mjs
   ```

   - 输出 `MISSING in zh` / `MISSING in en` 必须为 0
   - `only in zh` / `only in en` 必须为 0
   - 若有动态模板 key，逐个核对可能取值是否有对应翻译
   - 脚本发现缺失或单边 key 时以非 0 退出，可用于拦截

2. **扫描硬编码中文**

   ```bash
   node .github/skills/canvas-i18n-check/scripts/scan-hardcoded.mjs
   # 需要包含 CGTW / lens-combo-demo 时：
   node .github/skills/canvas-i18n-check/scripts/scan-hardcoded.mjs --all
   ```

   - 优先处理 `attributes`（`title`、`aria-label`、`placeholder`、`label`、`okText`、`cancelText`）和 `messages`（toast、confirm）
   - 再处理 `jsx`（按钮文字、空状态、弹窗说明、表格列）
   - `data` / `other` 多是业务数据、正则、模型提示词，确认后再决定是否翻译
   - 判断“用户可见”的标准：会出现在按钮、菜单、提示、占位符、表单校验、空状态、弹窗或 toast 中

3. **修复约定**

   - 组件用 `useTranslation()` 的 `t()`；service/store 中可用 `import i18n from "@/i18n"` 后 `i18n.t()`
   - 新 key 同时写入 `zh-CN.ts` 与 `en-US.ts`，保持结构对称
   - 命名按区域归类：`admin.users.*`、`admin.projects.*`、`admin.userChannels.*`、`branding.*`、`login.*`、`setup.*`、`projects.*`、`config.*`、`common.*`
   - 能复用已有 key 就复用（如 `common.save`、`common.delete`、`assets.kinds.*`、`canvas.assetPicker.*`）
   - 插值统一 `{{name}}` 风格；不要把中文标点写死在代码里（列表分隔符用 locale key）
   - 日期/时间格式跟随当前语言：`i18n.resolvedLanguage === "en-US" ? "en-US" : "zh-CN"`
   - 服务端错误、模型提示词、内部标记保持原样

4. **回归验证**

   ```bash
   cd infinite-canvas/web
   npm run typecheck
   npm run build
   ```

   - `typecheck` 若只剩与本次无关的既有错误，在交付说明中注明
   - 构建后确认 `dist/index.html` 引用的 JS 包含新增的 key
   - 实际切换中英文检查：登录页、全局设置、品牌设置、用户/渠道/项目管理、项目资产、初始化向导、画布提示词与预设面板
   - 重点看英文变长导致的换行/溢出，以及是否出现形如 `admin.users.title` 的原始 key

5. **交付**

   - 按 [canvas-manual-upgrade](../canvas-manual-upgrade/SKILL.md) 构建并生成 `.68` 源码包和 `.69` 离线包；仅修改 skill/文档时不需要打包
   - 在 `CHANGELOG.md` 的 `Unreleased` 记录本次国际化补齐；在 `docs/content/docs/progress/pending-test.mdx` 增加语言切换的测试项

## 常见坑

- 同一个字符串在多个页面出现，优先复用同一 key，避免造多个近义 key
- `t(\`assets.kinds.${value}\`)` 这类动态 key，`value` 为 `all` 时必须走 `common.all`，不能拼出不存在的 key
- 带插值的 toast 要用 `t("key", { error })`，不要手写模板字符串
- 只加中文 key 或只加英文 key 会造成单边翻译，脚本会报错
- 翻译 `label`/`description` 后，英文长度可能导致按钮挤压，必要时调整 `max-w`、`line-clamp` 或布局
