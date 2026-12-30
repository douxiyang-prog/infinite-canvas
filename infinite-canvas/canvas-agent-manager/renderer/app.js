const elements = {
  statusPill: document.querySelector("#status-pill"),
  statusText: document.querySelector("#status-text"),
  statusDetail: document.querySelector("#status-detail"),
  agentUrl: document.querySelector("#agent-url"),
  token: document.querySelector("#token"),
  logs: document.querySelector("#logs"),
  port: document.querySelector("#port"),
  runtime: document.querySelector("#runtime"),
  canvasUrl: document.querySelector("#canvas-url"),
  codexProvider: document.querySelector("#codex-provider"),
  codexLocal: document.querySelector("#codex-local"),
  codexApi: document.querySelector("#codex-api"),
  codexLogin: document.querySelector("#codex-login"),
  refreshLogin: document.querySelector("#refresh-login"),
  codexBaseUrl: document.querySelector("#codex-base-url"),
  codexModel: document.querySelector("#codex-model"),
  codexApiKey: document.querySelector("#codex-api-key"),
  proxyHost: document.querySelector("#proxy-host"),
  proxyPort: document.querySelector("#proxy-port"),
  proxyBypass: document.querySelector("#proxy-bypass"),
  proxyStatus: document.querySelector("#proxy-status"),
  proxyEnableButton: document.querySelector("#proxy-enable"),
  proxyDisableButton: document.querySelector("#proxy-disable"),
  startOnLaunch: document.querySelector("#start-on-launch"),
  autoRestart: document.querySelector("#auto-restart"),
  minimizeToTray: document.querySelector("#minimize-to-tray"),
  startButton: document.querySelector("#start-btn"),
  stopButton: document.querySelector("#stop-btn"),
  restartButton: document.querySelector("#restart-btn"),
  saveButton: document.querySelector("#save-settings"),
  openCanvas: document.querySelector("#open-canvas"),
  openInternalCanvas: document.querySelector("#open-internal-canvas"),
  copyToken: document.querySelector("#copy-token"),
  toggleToken: document.querySelector("#toggle-token"),
  openData: document.querySelector("#open-data"),
  clearLogs: document.querySelector("#clear-logs"),
  toast: document.querySelector("#toast"),
};

let currentState = null;
let tokenVisible = false;
let clearedBefore = 0;
let toastTimer = null;

const statusLabels = {
  stopped: "已停止",
  starting: "正在启动",
  running: "运行中",
  stopping: "正在停止",
  error: "需要处理",
};

function maskToken(value) {
  if (!value) return "尚未生成";
  return tokenVisible ? value : `${value.slice(0, 6)}${"•".repeat(Math.max(12, value.length - 6))}`;
}

function render(state) {
  currentState = state;
  elements.statusPill.className = `status-pill ${state.status}`;
  elements.statusPill.querySelector("strong").textContent = statusLabels[state.status] || state.status;
  elements.statusText.textContent = statusLabels[state.status] || state.status;
  const runtimeDetail = state.pid
    ? `PID ${state.pid} · Node ${state.electronNodeVersion}`
    : state.lastError || `Node ${state.electronNodeVersion}`;
  elements.statusDetail.textContent = `v${state.version} · ${runtimeDetail}`;
  elements.agentUrl.textContent = state.agentUrl;
  elements.agentUrl.title = state.agentUrl;
  elements.token.textContent = maskToken(state.token);
  elements.token.title = tokenVisible ? state.token : "Token 默认隐藏";
  elements.startButton.disabled = state.status !== "stopped" && state.status !== "error";
  elements.stopButton.disabled = state.status !== "running" && state.status !== "starting";
  elements.restartButton.disabled = state.status === "starting" || state.status === "stopping" || state.status === "stopped";
  const updating = state.update?.status === "checking" || state.update?.status === "downloading" || state.update?.status === "downloaded";
  elements.port.value = state.settings.port;
  const dshOption = elements.runtime.querySelector('option[value="dsh"]');
  dshOption.hidden = !state.components?.dsh;
  dshOption.disabled = !state.components?.dsh;
  const codexOption = elements.runtime.querySelector('option[value="codex"]');
  codexOption.hidden = !state.components?.codex;
  codexOption.disabled = !state.components?.codex;
  elements.runtime.value = state.settings.runtime;
  elements.canvasUrl.value = state.settings.canvasUrl;
  elements.codexProvider.value = state.settings.codexProvider;
  updateCodexFields();
  elements.codexBaseUrl.value = state.settings.codexBaseUrl;
  elements.codexModel.value = state.settings.codexModel;
  elements.codexApiKey.value = "";
  elements.proxyHost.value = state.settings.proxyHost;
  elements.proxyPort.value = state.settings.proxyPort;
  elements.proxyBypass.value = state.settings.proxyBypass;
  elements.proxyStatus.textContent = state.settings.proxyEnabled ? "已启用" : "已关闭";
  elements.proxyStatus.className = `proxy-status ${state.settings.proxyEnabled ? "enabled" : "disabled"}`;
  elements.proxyEnableButton.disabled = state.settings.proxyEnabled;
  elements.proxyDisableButton.disabled = !state.settings.proxyEnabled;
  elements.startOnLaunch.checked = state.settings.startOnLaunch;
  elements.autoRestart.checked = state.settings.autoRestart;
  elements.minimizeToTray.checked = state.settings.minimizeToTray;
  const visibleLogs = state.logs.slice(clearedBefore);
  elements.logs.textContent = visibleLogs.join("\n") || "暂无日志";
  elements.logs.scrollTop = elements.logs.scrollHeight;
}

function showToast(text, error = false) {
  clearTimeout(toastTimer);
  elements.toast.textContent = text;
  elements.toast.className = `toast visible${error ? " error" : ""}`;
  toastTimer = setTimeout(() => {
    elements.toast.className = "toast";
  }, 3200);
}

async function run(action, successText) {
  try {
    const state = await action();
    if (state) render(state);
    if (successText) showToast(successText);
  } catch (error) {
    showToast(error instanceof Error ? error.message : String(error), true);
  }
}

elements.startButton.addEventListener("click", () => {
  elements.startButton.disabled = true;
  void run(() => window.manager.start(), "Canvas Agent 已启动");
});
elements.stopButton.addEventListener("click", () => {
  elements.stopButton.disabled = true;
  void run(() => window.manager.stop(), "Canvas Agent 已停止");
});
elements.restartButton.addEventListener("click", () => {
  elements.restartButton.disabled = true;
  void run(() => window.manager.restart(), "Canvas Agent 已重启");
});
const codexProviderPresets = {
  deepseek: { baseUrl: "https://api.deepseek.com/", model: "deepseek-flash" },
  best100: { baseUrl: "https://api.100b.best/v1", model: "gpt-6-astra" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-6-astra" },
};

async function refreshLogin() {
  elements.refreshLogin.disabled = true;
  elements.codexLogin.textContent = "正在检查登录状态…";
  try {
    const login = await window.manager.codexLogin();
    elements.codexLogin.textContent = login.message;
    elements.codexLogin.style.color = login.ok ? "#4ade80" : "#fbbf24";
  } catch {
    elements.codexLogin.textContent = "无法检查登录状态，请重新刷新。";
  } finally {
    elements.refreshLogin.disabled = false;
  }
}

function updateCodexFields() {
  const local = elements.codexProvider.value === "local";
  elements.codexApi.hidden = local;
  if (local && elements.codexLocal.hidden && !elements.refreshLogin.disabled) void refreshLogin();
  elements.codexLocal.hidden = !local;
}

elements.refreshLogin.addEventListener("click", refreshLogin);
elements.codexProvider.addEventListener("change", () => {
  elements.codexApiKey.value = "";
  updateCodexFields();
  const preset = codexProviderPresets[elements.codexProvider.value];
  if (!preset) return;
  elements.codexBaseUrl.value = preset.baseUrl;
  elements.codexModel.value = preset.model;
  elements.codexApiKey.focus();
});

elements.saveButton.addEventListener("click", () => run(() => window.manager.saveSettings({
  port: Number(elements.port.value),
  runtime: elements.runtime.value,
  canvasUrl: elements.canvasUrl.value,
  codexProvider: elements.codexProvider.value,
  codexBaseUrl: elements.codexBaseUrl.value,
  codexModel: elements.codexModel.value,
  codexApiKey: elements.codexApiKey.value,
  startOnLaunch: elements.startOnLaunch.checked,
  autoRestart: elements.autoRestart.checked,
  minimizeToTray: elements.minimizeToTray.checked,
}), "设置已保存"));
async function setProxy(enabled) {
  await run(() => window.manager.setProxy({
    proxyEnabled: enabled,
    proxyHost: elements.proxyHost.value,
    proxyPort: Number(elements.proxyPort.value),
    proxyBypass: elements.proxyBypass.value,
  }), enabled ? "代理已开启" : "代理已关闭");
}

elements.proxyEnableButton.addEventListener("click", () => void setProxy(true));
elements.proxyDisableButton.addEventListener("click", () => void setProxy(false));

elements.copyToken.addEventListener("click", () => run(async () => {
  await window.manager.copyToken();
  showToast("Token 已复制");
  return null;
}));
elements.toggleToken.addEventListener("click", () => {
  tokenVisible = !tokenVisible;
  elements.toggleToken.textContent = tokenVisible ? "隐藏" : "显示";
  if (currentState) render(currentState);
});
elements.openCanvas.addEventListener("click", () => run(async () => {
  await window.manager.openCanvas();
  return null;
}));
elements.openInternalCanvas.addEventListener("click", () => run(async () => {
  await window.manager.openInternalCanvas();
  return null;
}));
elements.openData.addEventListener("click", () => run(async () => {
  await window.manager.openDataFolder();
  return null;
}));
elements.clearLogs.addEventListener("click", () => {
  clearedBefore = currentState?.logs.length || 0;
  if (currentState) render(currentState);
});

window.manager.onState(render);
run(() => window.manager.getState());

const videoStatus = document.querySelector("#video-status");
const videoDetail = document.querySelector("#video-detail");
const videoOptions = document.querySelector("#video-options");
const videoButtons = document.querySelectorAll(".video-card button");
window.manager.onVideoProgress((text) => { videoDetail.textContent = text; });
async function updateVideo(action) {
  videoButtons.forEach((button) => { button.disabled = true; });
  videoStatus.className = "proxy-status disabled";
  videoStatus.textContent = action === "check" ? "检测中" : "安装中";
  videoDetail.textContent = action === "offline" ? "请选择安装包…" : "正在检查视频插件…";
  try {
    const result = await window.manager.video(action);
    videoStatus.textContent = result.ready ? "可用" : "不可用";
    videoStatus.classList.toggle("enabled", result.ready);
    videoStatus.classList.toggle("disabled", !result.ready);
    videoDetail.textContent = result.detail;
    videoOptions.hidden = Boolean(result.managed || result.custom);
    if (result.managed && action !== "check") showToast("视频插件已就绪，可直接重新提交视频");
  } catch (error) {
    videoStatus.textContent = action === "check" ? "检测失败" : "安装失败";
    videoDetail.textContent = error.message.replace(/^Error invoking remote method .*?: Error: /, "");
  } finally {
    videoButtons.forEach((button) => { button.disabled = false; });
  }
}
for (const button of videoButtons) button.addEventListener("click", () => updateVideo(button.id.slice(6)));
void updateVideo("check");
