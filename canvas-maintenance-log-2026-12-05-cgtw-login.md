# Canvas 维护记录 — CGTW 登录接入（2026-12-05）

## 背景

画布 CGTW 模块原来只支持「本机 CGTW 客户端免密」和「CGTW 账号密码」两种登录，不接入 KJ Pipeline 门户体系，无法按用户区分任务。目标是把 cgtwq-master（CGTeamWork Toolkit）的登录模式引入画布 CGTW，同时保留原生登录方式，并最终实现打开页面免登录自动连接。

## master 与画布 Agent 的登录差异（改造前）

| 维度 | cgtwq-master | 画布 Agent（改造前） |
|---|---|---|
| 登录层级 | 门户 MySQL 验密 + 机器人 CGTW 账号两层 | 只登 CGTW（客户端登录态优先，账号密码回退） |
| 客户端依赖 | 不依赖（客户端只是可选拉起按钮） | 优先依赖（读 64999 登录态） |
| 凭据存储 | config.json 明文（内网信任模型） | Agent 内存 |
| 我的任务 | 按门户 cgtw_artist/别名匹配 | 按 CGTW 账号显示名精确匹配 |
| 项目权限 | vendor 按 project_access 过滤 | 不过滤 |

## 实现的方案

### 1. 门户登录模式（同 master）

网页 CGTW 连接面板新增「门户登录」：

- Agent 验 `kj_pipeline.portal_users`（单连接完成验密 + project_access 查询，镜像 master `core/mysql_auth.py`）
- 验证通过后用机器人账号登 `api.php`，不依赖 CGTW 客户端
- vendor：项目按 `project_access` 过滤；"我的任务"按 `cgtw_artist` + 别名做 `has` 子串匹配，任务制作人为逗号分隔多名也能命中；未配置制作人名时返回空并提示
- admin：项目与任务均不过滤，保留"我的任务/全部任务"切换
- 401 自动用机器人账号重登一次（同 master 的续期行为），机器人密码只存 Agent 内存

### 2. 免登录自动连接（默认）

打开 CGTW 页面自动尝试，无需任何输入：

1. 先读本机 CGTW 客户端登录态（保持原行为）
2. 失败则用机器人账号自动登 `api.php`
3. 身份映射：用**当前画布登录用户名**免密查 `portal_users`
   - 查到 → 按门户身份过滤（同门户登录）
   - 查不到 → 机器人身份看全部任务，隐藏"我的任务"切换
4. 用户主动退出后本次浏览不再自动重登，刷新页面恢复
5. 手动「CGTW 登录 / 门户登录」面板保留，仅在自动登录失败时出现

### 3. 配置来源（后读覆盖前）

1. `%PROGRAMDATA%\CGTeamWorkToolkit\config.json`（master 机器级配置）
2. `%APPDATA%\CGTeamWorkToolkit\config.json`（master 用户级配置）
3. `cgtw-settings.json` 的 `masterConfigPath` 指向的 master config.json（非标准位置）
4. `~/.infinite-canvas/cgtw-settings.json` 的 `robot` / `portal` 显式配置

本机配置：

```json
{ "masterConfigPath": "C:/Users/lynn/Documents/GitHub/cgtwq-master/cgtwq-master/config.json" }
```

## 改动文件

| 文件 | 改动 |
|---|---|
| `canvas-agent/src/cgtw/portal.ts` | 新增：门户验密、免密身份查询、master 配置读取（程序数据/AppData/masterConfigPath） |
| `canvas-agent/src/cgtw/client.ts` | 新增 `robot` 模式自动登录；统一门户身份过滤；token 过期自动重登 |
| `canvas-agent/src/cgtw/router.ts` | session 返回身份与任务范围（scope: toggle/mine/all） |
| `canvas-agent/src/cgtw/client.test.ts` | taskFilter 多制作人名匹配测试 |
| `canvas-agent/package.json` | 新增 `mysql2` 依赖（纯 JS，可离线打包） |
| `web/src/components/cgtw/cgtw-connect.tsx` | 自动登录流程；「CGTW 登录 / 门户登录」切换 |
| `web/src/components/cgtw/cgtw-task-list.tsx` | scope 驱动任务范围与切换显隐；头部身份显示（门户/自动/本机客户端/账号登录） |
| `web/src/services/api/cgtw.ts` | session 类型与登录参数扩展 |
| `canvas-agent/src/cgtw/README.md` | 登录方式与配置说明 |
| `CHANGELOG.md` | Unreleased 追加两条记录 |
| `docs/.../pending-test.mdx` | 新增自动登录与门户登录测试项 |

## 验证结果

- Agent `tsc` 构建通过，cgtw 相关测试全过
- Web 构建通过；typecheck 仅存量无关错误（`model-script-editor.tsx:58`）
- 真实链路验证（本机）：

```
robot server: http://192.168.1.251/api.php（读自 master config.json）✓
zqt → 竹蜻蜓 / vendor / 制作名 ["zqt","竹蜻蜓"] / 项目 proj_wmzb2 ✓
自动登录 mode=robot，可见项目仅 proj_wmzb2，"我的任务" 267 条 ✓
```

## 交付物

### 服务器升级包（2026-12-05 20:57）

| 包 | SHA256 前 16 位 |
|---|---|
| `canvas-build-src-20261205-205737-cgtw-auto-login-source.tar.gz` | `08bbc3dcdd6844fb` |
| `canvas-build-src-20261205-205737-cgtw-auto-login-69-offline.tar.gz` | `f301d2e448fc5af5` |

已核验：必需文件齐全、改动进包、构建产物含新逻辑、`.69` 包 Dockerfile 替换正确。

升级命令（PowerShell，先上传再执行）：

```powershell
scp -i "C:\Users\lynn\.ssh\canvas-deploy" "C:\Users\lynn\Documents\GitHub\canvas\canvas-build-src-20261205-205737-cgtw-auto-login-source.tar.gz" lynn@192.168.1.68:/tmp/

ssh -t -i "C:\Users\lynn\.ssh\canvas-deploy" lynn@192.168.1.68 "cd /opt/infinite-canvas-deploy && sudo bash update-canvas-from-tar.sh /tmp/canvas-build-src-20261205-205737-cgtw-auto-login-source.tar.gz"

scp -i "C:\Users\lynn\.ssh\canvas-deploy" "C:\Users\lynn\Documents\GitHub\canvas\canvas-build-src-20261205-205737-cgtw-auto-login-69-offline.tar.gz" lynn@192.168.1.69:/tmp/

ssh -t -i "C:\Users\lynn\.ssh\canvas-deploy" lynn@192.168.1.69 "cd /opt/infinite-canvas-deploy && sudo bash update-canvas-from-tar.sh /tmp/canvas-build-src-20261205-205737-cgtw-auto-login-69-offline.tar.gz"
```

### Canvas Agent Manager 安装包（Lite，2026-12-05 21:02）

```
infinite-canvas/canvas-agent-manager/release/canvas-agent-manager-0.3.0-lite-setup.exe
```

已核验包内 Agent 包含自动登录与门户逻辑；安装前需先托盘退出旧 Manager。

## 测试清单

1. 安装新 Manager → 建好 `cgtw-settings.json` → 打开 CGTW 页面：应免登录直接进列表，头部显示 `自动 · <门户显示名>`
2. 画布用户名与门户用户名一致时，"我的任务"为门户用户任务（zqt 约 267 条），项目按 project_access 过滤
3. 画布用户名匹配不到门户用户时，全部任务可见、无「我的任务」切换
4. 点退出后本页不再自动重登；刷新后恢复自动登录
5. 手动门户登录、客户端登录、CGTW 账密登录均正常
6. 并发验证：master 与画布同时用同一机器人账号操作 10 分钟，确认互不踢下线
7. 无机器人配置的机器：自动登录失败后回到连接面板并给出配置提示

## 已知限制与注意事项

- 身份映射依赖「画布登录用户名 = 门户用户名」；不同名时以机器人身份看全部任务（可用手动门户登录指定账号）
- 机器人账号密码目前维护两份来源（master config.json 与可选的 cgtw-settings.json），改密时注意同步
- 自动登录优先使用本机客户端登录态，客户端在线时身份来自客户端而不是门户映射
- 管理员切换「我的任务」时按自己的制作名过滤（门户管理员通常未配置制作名，此时等同全部任务）
