---
name: canvas-manual-upgrade
description: 'Use after completing infinite-canvas program changes, or when asked to package updates, generate deployment archives, upgrade the .68 and .69 servers manually, or provide scp/ssh update commands. Build current frontend assets, generate a .68 source archive and a .69 offline archive, verify both, and provide commands without deploying automatically.'
---

# Canvas 双机手动升级交付

## 适用范围

- 仅用于本工作区的 infinite-canvas 项目。
- 每次完成影响程序运行的源码、配置或静态资源修改后，默认执行此流程，不等用户再次要求打包。
- 用户明确要求本次不打包时遵循该要求。仅修改文档、skill 或开发指引时不需要重新打包程序。
- 这是生成部署包和提供手动命令的流程，不是正式发版本；不要因此提交 Git、打 tag 或修改版本号。
- 不自动执行 scp、ssh、服务器更新或重启。上传和升级由用户手动执行，除非用户另行明确授权。

## 路径和既有流程

- 工作区根目录下的 `infinite-canvas` 是程序源码目录，更新包保存在工作区根目录。
- 更新脚本及说明：`infinite-canvas/deploy/update-canvas-from-tar.sh`、`infinite-canvas/deploy/UPDATE_FROM_TAR.md`。
- `.68` 使用标准 `Dockerfile` 和 `server/Dockerfile`，在服务器构建源码。
- `.69` 使用预构建的 `web/dist`；包内以 `Dockerfile.69` 替换根 `Dockerfile`，以 `server/Dockerfile.69` 替换 `server/Dockerfile`。只替换压缩包内的内容，不改工作区原文件。
- `.69` 前端必须从干净的 `nginx` 基础镜像重建；API 必须从干净的 `oven/bun` 基础镜像重建，并且只从旧 API `latest` 复制 `/app/node_modules`。最终阶段不得继承 Canvas `latest` 的旧镜像层。
- `.69` 的离线方式依赖服务器已有 Nginx、Bun 基础镜像和 API `latest` 中可复用的依赖，不是包含 Docker 镜像的独立安装包。依赖清单或基础镜像变化时，改用源码包完整安装，不能把缺少依赖的包标为可离线升级。

## 操作步骤

1. 检查当前工作区改动，保留用户已有修改；阅读当前更新脚本和 Dockerfile，确认本次仍适用既有流程。
2. 在程序的 `web` 目录运行 `npm run build`，生成最新前端产物。不得直接使用旧 `dist` 打包 `.69`。构建失败时明确报告并修复本次改动导致的问题，不交付成功外观的旧包。
3. 使用同一个本地时间戳和简短英文改动主题命名两个新包，不覆盖历史包：
   - `.68`：`canvas-build-src-YYYYMMDD-HHMMSS-<topic>-source.tar.gz`
   - `.69`：`canvas-build-src-YYYYMMDD-HHMMSS-<topic>-69-offline.tar.gz`
4. 两个包都包含完整当前源码及新生成的 `web/dist`，顶层目录必须为 `infinite-canvas/`。包含未提交和本次新增的相关源码，不要只打包 Git HEAD。
5. 优先从 Git 跟踪文件及未忽略的新源码生成清单，再显式加入新的 `web/dist`。排除 `.git`、`node_modules`、历史归档、日志、缓存、运行数据、私钥和真实 `.env`；保留所需锁文件、SQL、部署脚本和 `.env.example` 等配置样例。不要复制用户数据或凭据。
6. 核验两包可完整读取，路径无绝对路径或 `..`，至少包含：
   - `infinite-canvas/Dockerfile`
   - `infinite-canvas/server/Dockerfile`
   - `infinite-canvas/web/package.json`
   - `infinite-canvas/web/bun.lock`
   - `infinite-canvas/web/dist/index.html` 及其引用的资源
   - 当前后端源码、SQL 和更新脚本。
7. 核对本次修改确实进入源码和前端产物，核对 `.69` 包内两份 Dockerfile 的替换结果，计算两个包的 SHA256。检查 `.69` 前端最终阶段不是 Canvas `latest`；API 只能将旧 `latest` 用作依赖复制阶段，最终阶段必须是干净 Bun 镜像。检查文件内容而非仅依据文件名或时间。
8. 每次完成影响程序运行的修改后，报告生成路径、验证结果及“尚未上传或部署”，并**必须给出下面四条可直接复制的手动命令**。不得只给包名或让用户自行拼命令；命令中必须替换为本次真实生成的文件名与本地绝对路径，不留下占位符。
9. 如果本次修改了 `infinite-canvas/canvas-agent` 或 `canvas-agent-manager`，额外生成新版 Canvas Agent Manager 安装包，复制到工作区根目录，并给出真实的本机 PowerShell 安装命令。必须明确说明这次是否需要重装 Agent；涉及新增 Agent HTTP/MCP 接口、schema 或运行时协议时，要求先安装后再验证对应功能。

## 手动操作命令模板

所有命令由用户在本机 Windows PowerShell 执行。SSH 私钥使用本机用户目录下的 `.ssh\canvas-deploy`；不读取或复制私钥内容。当前服务器和账号如下，用户提供新值时同步调整。

### 上传到 .68

```powershell
scp -i "$env:USERPROFILE\.ssh\canvas-deploy" "<源码包本地绝对路径>" lynn@192.168.1.68:/tmp/
```

### 上传到 .69

```powershell
scp -i "$env:USERPROFILE\.ssh\canvas-deploy" "<离线包本地绝对路径>" lynn@192.168.1.69:/tmp/
```

### 从本机更新 .68

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\canvas-deploy" lynn@192.168.1.68 "cd /opt/infinite-canvas-deploy && sudo bash update-canvas-from-tar.sh /tmp/<本次源码包文件名>"
```

### 从本机更新 .69

```powershell
ssh -t -i "$env:USERPROFILE\.ssh\canvas-deploy" lynn@192.168.1.69 "cd /opt/infinite-canvas-deploy && sudo bash update-canvas-from-tar.sh /tmp/<本次离线包文件名>"
```

### 安装 Canvas Agent Manager（仅 Agent 代码有变化时）

```powershell
Start-Process "<本次 Agent Manager 安装包本地绝对路径>"
```

先上传成功再执行对应更新命令。`&&` 位于远端 Linux shell 的引号内，不是本机 PowerShell 运算符。提醒升级会重建并重启服务，分别确认最后输出“健康检查通过”和“更新完成”；本机构建和包校验通过不等于服务器已经升级成功。
手动命令部分必须与本次实际交付物一一对应。只有文档或 Skill 本身修改时可不打包，不得用“下次记得”或仅提供安装说明替代真实命令。

## 已验证的具体命令实例

下面这组命令已在 `light-presets` 升级包上逐条验证通过，包含两个上传命令和两个远端更新命令。实际生成新包时替换其中的时间戳、主题和路径，但保留这种“先上传、再更新、两台机器分开执行”的形式。

### 上传 `.68`

```powershell
scp -i "C:\Users\lynn\.ssh\canvas-deploy" "C:\Users\lynn\Documents\GitHub\canvas\canvas-build-src-20261118-170114-light-presets-source.tar.gz" lynn@192.168.1.68:/tmp/
```

### 上传 `.69`

```powershell
scp -i "C:\Users\lynn\.ssh\canvas-deploy" "C:\Users\lynn\Documents\GitHub\canvas\canvas-build-src-20261118-170114-light-presets-69-offline.tar.gz" lynn@192.168.1.69:/tmp/
```

### 更新 `.68`

```powershell
ssh -t -i "C:\Users\lynn\.ssh\canvas-deploy" lynn@192.168.1.68 "cd /opt/infinite-canvas-deploy && sudo bash update-canvas-from-tar.sh /tmp/canvas-build-src-20261118-170114-light-presets-source.tar.gz"
```

### 更新 `.69`

```powershell
ssh -t -i "C:\Users\lynn\.ssh\canvas-deploy" lynn@192.168.1.69 "cd /opt/infinite-canvas-deploy && sudo bash update-canvas-from-tar.sh /tmp/canvas-build-src-20261118-170114-light-presets-69-offline.tar.gz"
```

不要给命令块添加本地 PowerShell 的 `&&`，也不要省略 `ssh -t`。`&&` 只保留在远端双引号内的 Linux 命令中，用于先进入 `/opt/infinite-canvas-deploy` 再执行更新脚本。每条命令完成后应检查退出码；`.68` 和 `.69` 都必须分别看到更新脚本输出“健康检查通过”和“更新完成”。

## Docker 镜像层数与缓存故障

### 已验证故障特征

旧 `.69` Dockerfile 从上一次 `infinite-canvas:latest` 继续构建时，每次升级约增加 6 层。长期累积后会超过 overlayfs 的挂载参数限制：

- BuildKit：`mount source: overlay ... no such file or directory`
- Legacy builder：`mount options is too long`
- 旧历史可能同时出现 `invalid argument`
- 前端/API `latest` 达到约 500–600 层时高度可疑。
- `web/dist` 缺失不是该类报错的原因；先用镜像层数和存储驱动判断。

只读确认：

```bash
docker info --format 'driver={{.Driver}} driverStatus={{json .DriverStatus}}'
docker history --no-trunc ghcr.io/douxiyang-prog/infinite-canvas:latest | wc -l
docker history --no-trunc ghcr.io/douxiyang-prog/infinite-canvas-api:latest | wc -l
docker image ls | grep 'backup-'
```

### 已验证恢复方式

1. 不修改或删除 `/var/lib/docker`。
2. 若仅为旧 `.69` 离线镜像层数累积，停止使用该离线包，改用同一版本 `.68 source` 包在 `.69` 通过完整源码构建。
3. BuildKit 当前可用时优先直接执行更新脚本；新镜像应从 `nginx:1.27-alpine` 和 `oven/bun:1.3.13` 重建。
4. 修复成功后先确认健康检查与运行容器；预期前端约 25 层、API 约 24 层。
5. 修复 `.69` Dockerfile 后才恢复使用离线包：前端最终阶段从干净 Nginx 镜像构建，API 最终阶段从干净 Bun 镜像构建，仅从旧 API 镜像复制依赖。

### 备份与缓存清理

先保留当前运行的 `latest` 和每个仓库最新一组 `backup-*`，删除其他旧备份：

```bash
for repo in \
  ghcr.io/douxiyang-prog/infinite-canvas \
  ghcr.io/douxiyang-prog/infinite-canvas-api
do
  mapfile -t tags < <(
    docker image ls "$repo" \
      --format '{{.Repository}}:{{.Tag}}' |
      grep ':backup-' |
      sort -r
  )

  echo "KEEP ${tags[0]}"
  for tag in "${tags[@]:1}"; do
    docker rmi "$tag"
  done
done
```

若镜像因容器占用而无法删除，不要直接 `docker rmi -f`。先检查：

```bash
docker ps -a --format '{{.ID}} {{.Names}} {{.Status}} {{.Image}}'
```

只删除已确认非运行状态的临时容器，使用准确容器 ID，然后重试标签删除。只有服务运行稳定且不再需要回滚时，才删除最后一组 `backup-*`。

旧离线构建缓存可安全清理：

```bash
docker builder prune --all --force
docker image prune -f
docker system df
```

这些命令不删除当前运行容器、`latest`、数据库卷或有标签的基础镜像。不要使用 `docker system prune -a`，也不要删除 Docker 数据目录。
