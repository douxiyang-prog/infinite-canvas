// Canvas 模型调用脚本（可选）：HappyWan / happywan-prime，经 New API 的 happywan 任务插件。
//
// 用法：在 Canvas「渠道」里为 happywan 和 happywan-prime 两个模型粘贴本文件内容到「调用脚本」。
// 不粘贴也能生成文生视频、首尾帧和参考图视频；粘贴后会把参考视频/音频先上传到 Canvas
// 公共文件存储，再以 HappyWan 需要的公网 URL 提交，因此参考视频、视频编辑/延长也能用。
//
// 前提：
// 1. New API 已上传并启用 happywan 插件，渠道绑定该插件并包含这两个模型；
// 2. Canvas 服务端已配置 CANVAS_PUBLIC_BASE_URL（参考视频上传后上游必须能访问）；
// 3. 当前用户已登录 Canvas（脚本会用同源会话上传文件）。

const referenceMode = params.mode === "reference" || videos.length > 0 || audios.length > 0 || images.length > 2;

async function uploadPublic(file, kind) {
  const storageKey = kind + ":" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const form = new FormData();
  form.set("file", file, file.name || kind);
  form.set("area", "input");
  form.set("kind", kind);
  form.set("storageKey", storageKey);
  const stored = await fetch("/api/files", { method: "POST", credentials: "same-origin", body: form });
  const storedData = await stored.json().catch(function () { return null; });
  if (!stored.ok || !storedData || !storedData.storageKey) throw new Error("参考素材上传失败");
  const publicResponse = await fetch("/api/files/public-url?storageKey=" + encodeURIComponent(storedData.storageKey), { credentials: "same-origin", cache: "no-store" });
  const publicData = await publicResponse.json().catch(function () { return null; });
  if (!publicResponse.ok || !publicData || !publicData.url) throw new Error("参考素材公网地址获取失败");
  return publicData.url;
}

const content = [{ type: "text", text: prompt }];
images.forEach(function (url, index) {
  const role = referenceMode ? "reference_image" : index === 0 ? "first_frame" : "last_frame";
  content.push({ type: "image_url", image_url: { url: url }, role: role });
});
for (const video of videos) {
  content.push({ type: "video_url", video_url: { url: await uploadPublic(video, "video") }, role: "reference_video" });
}
for (const audio of audios) {
  content.push({ type: "audio_url", audio_url: { url: await uploadPublic(audio, "audio") }, role: "reference_audio" });
}

const created = await http.post("/videos", {
  model: model,
  prompt: prompt,
  seconds: Number(params.seconds) || 5,
  metadata: {
    content: content,
    resolution: params.resolution,
    ratio: params.ratio,
    generate_audio: params.generateAudio,
    watermark: params.watermark,
  },
});
const taskId = created && (created.id || created.task_id || (created.data && created.data.id));
if (!taskId) throw new Error("HappyWan 未返回任务 ID");

const task = await poll(
  function () {
    return http.get("/videos/" + encodeURIComponent(taskId));
  },
  function (value) {
    const data = value && value.data ? value.data : value;
    const status = String((data && data.status) || "").toLowerCase();
    if (status === "failed" || status === "cancelled") {
      throw new Error((data.error && data.error.message) || "HappyWan 生成失败");
    }
    if (status === "completed") return data;
    return false;
  },
  { intervalMs: 10000, timeoutMs: 30 * 60 * 1000 },
);

const blob = await http.get("/videos/" + encodeURIComponent(task.id || taskId) + "/content", { responseType: "blob" });
if (blob && blob.type && blob.type.indexOf("json") >= 0) throw new Error(await blob.text());
return blob;
