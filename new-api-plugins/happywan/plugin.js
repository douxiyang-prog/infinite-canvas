// HappyWan video generation through qianwenai's DashScope-compatible async API.
// Models: happywan (standard) and happywan-prime (faster, same capabilities).
//
// The plugin serves the host's OpenAI Video protocol, so Canvas can keep calling
// POST /v1/videos and GET /v1/videos/:task_id. It also accepts DashScope's native
// create-task body for curl / SDK testing.
//
// Reference videos must be public http(s) (or oss://) URLs: HappyWan does not
// accept Base64 video input. Images and audio accept Base64 data URLs, so
// multipart uploads are inlined for those two media types.

const MODEL_PROFILES = {
  happywan: { resolutions: ["480P", "720P", "1080P"], maxDuration: 45 },
  "happywan-prime": { resolutions: ["480P", "720P", "1080P"], maxDuration: 45 },
};
const MODELS = Object.keys(MODEL_PROFILES);
const RESOLUTIONS = ["480P", "720P", "1080P"];
const RATIOS = ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];
const TASK_TYPES = ["auto", "reference", "edit", "extend"];
const MEDIA_TYPES = {
  first_frame: 1,
  last_frame: 1,
  reference_image: 1,
  reference_video: 1,
  reference_audio: 1,
};
const LIMITS = {
  first_frame: 1,
  last_frame: 1,
  reference_image: 50,
  reference_video: 10,
  reference_audio: 10,
};
const MAX_IMAGE_BYTES = 30 * 1024 * 1024;
const MAX_AUDIO_BYTES = 15 * 1024 * 1024;

const USAGE_SCHEMA = {
  seconds: {
    type: "number",
    unit: "second",
    description: { en: "Total billable seconds (input video plus output video)", zh: "计费总秒数（输入视频加输出视频）" },
  },
  input_seconds: {
    type: "number",
    unit: "second",
    description: { en: "Input video seconds", zh: "输入视频秒数" },
  },
  output_seconds: {
    type: "number",
    unit: "second",
    description: { en: "Output video seconds", zh: "输出视频秒数" },
  },
  resolution: {
    enum: RESOLUTIONS,
    enumLabels: {
      "480P": { en: "480P", zh: "480P" },
      "720P": { en: "720P", zh: "720P" },
      "1080P": { en: "1080P", zh: "1080P" },
    },
    description: { en: "Output video resolution", zh: "输出视频分辨率" },
  },
};

export const meta = {
  apiVersion: 1,
  key: "happywan",
  name: "HappyWan",
  icon: "Bailian.Color",
  description: {
    en: "HappyWan video generation through the qianwenai DashScope-compatible API",
    zh: "通过千问AI平台 DashScope 兼容接口生成 HappyWan 视频",
  },
  version: "1.0.0",
  author: { name: "canvas" },
  models: MODELS,
  fetchMode: "per_task",
  upstreams: ["vendor"],
  submitResponseTypes: ["json"],
  requiredCapabilities: ["duration-auto@1"],
  usageSchema: USAGE_SCHEMA,
  usageProfiles: [{ models: MODELS, schema: USAGE_SCHEMA }],
  usageExamples: [
    { label: "720P · 5s", facts: { seconds: 5, input_seconds: 0, output_seconds: 5, resolution: "720P" } },
    { label: "1080P · 10s + 5s input", facts: { seconds: 15, input_seconds: 5, output_seconds: 10, resolution: "1080P" } },
    { label: "480P · 15s + 15s input", facts: { seconds: 30, input_seconds: 15, output_seconds: 15, resolution: "480P" } },
  ],
  protocols: [{ name: "openai_video", models: MODELS }],
};

function trimmed(value) {
  return String(value === undefined || value === null ? "" : value).trim();
}

function objectValue(value, name) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw new Error(name + " must be an object");
  return value;
}

function arrayValue(value) {
  if (value === undefined || value === null || value === "") return [];
  return Array.isArray(value) ? value : [value];
}

function boolValue(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  const text = String(value).toLowerCase();
  if (text === "true" || text === "1") return true;
  if (text === "false" || text === "0") return false;
  throw new Error("expected a boolean value");
}

function numberValue(value) {
  if (typeof value === "number") return value;
  const number = Number(value);
  return Number.isFinite(number) ? number : NaN;
}

function modelProfile(model) {
  const name = trimmed(model);
  if (!Object.prototype.hasOwnProperty.call(MODEL_PROFILES, name)) throw new Error("unsupported HappyWan model: " + (name || "(empty)"));
  return MODEL_PROFILES[name];
}

function normalizeResolution(value) {
  const raw = trimmed(value).toUpperCase();
  if (!raw) return "";
  if (RESOLUTIONS.indexOf(raw) >= 0) return raw;
  const size = /^(\d+)\s*[X*]\s*(\d+)$/.exec(raw);
  if (size) {
    const max = Math.max(Number(size[1]), Number(size[2]));
    if (max >= 1920) return "1080P";
    if (max >= 1280) return "720P";
    return "480P";
  }
  const tier = /^(\d+)P?$/.exec(raw);
  if (tier) {
    const pixels = Number(tier[1]);
    if (pixels === 480) return "480P";
    if (pixels === 720) return "720P";
    if (pixels >= 1080) return "1080P";
  }
  return "";
}

function resolutionFromSR(value) {
  const raw = trimmed(value);
  if (!raw) return "";
  if (/^\d+$/.test(raw)) return raw + "P";
  return normalizeResolution(raw);
}

function ratioOfSize(value) {
  const size = /^(\d+)\s*[X*]\s*(\d+)$/i.exec(trimmed(value));
  if (!size) return "";
  const width = Number(size[1]);
  const height = Number(size[2]);
  if (!width || !height) return "";
  const ratio = width / height;
  const candidates = [
    [21 / 9, "21:9"],
    [16 / 9, "16:9"],
    [4 / 3, "4:3"],
    [1, "1:1"],
    [3 / 4, "3:4"],
    [9 / 16, "9:16"],
  ];
  let best = "";
  let bestDistance = Infinity;
  for (const entry of candidates) {
    const distance = Math.abs(ratio - entry[0]);
    if (distance < bestDistance) {
      best = entry[1];
      bestDistance = distance;
    }
  }
  return bestDistance <= 0.02 ? best : "";
}

function normalizeRatio(value) {
  const raw = trimmed(value).toLowerCase();
  if (RATIOS.indexOf(raw) >= 0) return raw;
  return ratioOfSize(value);
}

function normalizeDuration(value, profile, taskType) {
  if (taskType === "edit" || taskType === "extend") return -1;
  const number = numberValue(value);
  if (value === undefined || value === null || value === "") return -1;
  if (number === -1) return -1;
  if (!Number.isInteger(number) || number < 2 || number > profile.maxDuration) {
    throw new Error("duration must be -1 or an integer between 2 and " + profile.maxDuration);
  }
  return number;
}

function isFileRef(value) {
  return !!value && typeof value === "object" && !Array.isArray(value) && typeof value.__fileRef === "string";
}

function checkMediaUrl(type, value) {
  if (isFileRef(value)) {
    if (type === "reference_video") throw new Error("HappyWan reference videos must be public http(s) URLs; file uploads are not supported for video");
    if (!value.encoding || (value.encoding !== "dataUrl" && value.encoding !== "base64")) throw new Error("invalid file reference for " + type);
    return;
  }
  const url = trimmed(value);
  if (!url) throw new Error("media URL is required");
  if (/^oss:\/\//i.test(url)) return;
  if (type === "reference_video") {
    if (!/^https?:\/\//i.test(url)) throw new Error("HappyWan reference videos must be public http(s) URLs");
    return;
  }
  if (type === "reference_audio") {
    if (!/^(https?:\/\/|data:audio\/)/i.test(url)) throw new Error("HappyWan audio must be an http(s) URL or a data:audio URL");
    return;
  }
  if (!/^(https?:\/\/|data:image\/)/i.test(url)) throw new Error("HappyWan images must be an http(s) URL or a data:image URL");
}

function filePlaceholder(file, kind) {
  const mimeType = trimmed(file.mimeType);
  const fallback = kind === "audio" ? "audio/mpeg" : "image/png";
  const valid = kind === "audio" ? /^audio\//i.test(mimeType) : /^image\//i.test(mimeType);
  return {
    __fileRef: file.ref,
    encoding: "dataUrl",
    mimeType: valid ? mimeType : fallback,
    maxBytes: kind === "audio" ? MAX_AUDIO_BYTES : MAX_IMAGE_BYTES,
  };
}

function entryUrl(value) {
  if (value && typeof value === "object" && !Array.isArray(value) && !isFileRef(value)) return value.url;
  return value;
}

function mediaEntry(type, url) {
  if (!MEDIA_TYPES[type]) throw new Error("unsupported media type: " + type);
  checkMediaUrl(type, url);
  return { type: type, url: url };
}

function normalizeMediaInput(value, defaultType, mode) {
  const items = [];
  for (const entry of arrayValue(value)) {
    if (entry === undefined || entry === null || entry === "") continue;
    if (typeof entry === "string" || isFileRef(entry)) {
      items.push(mediaEntry(defaultType, entry));
      continue;
    }
    if (typeof entry === "object" && !Array.isArray(entry)) {
      const type = trimmed(entry.type) || defaultType;
      if (!MEDIA_TYPES[type]) throw new Error("unsupported media type: " + type);
      items.push(mediaEntry(type, entry.url));
      continue;
    }
    throw new Error("invalid media entry");
  }
  return items;
}

function fieldsFirst(fields) {
  const result = {};
  for (const name of Object.keys(fields || {})) {
    const values = fields[name] || [];
    if (values.length > 1 && name !== "images" && name !== "image[]" && name !== "videos" && name !== "video[]" && name !== "audios" && name !== "audio[]") {
      throw new Error(name + " must be provided once");
    }
    result[name] = values.length ? values[0] : "";
  }
  return result;
}

function filesByField(files) {
  const groups = {};
  for (const file of files || []) {
    const field = String(file.field || "");
    if (!groups[field]) groups[field] = [];
    groups[field].push(file);
  }
  return groups;
}

function decodeMultipart(body) {
  const fields = fieldsFirst(body.fields || {});
  const groups = filesByField(body.files || []);
  const raw = {
    prompt: fields.prompt,
    seconds: fields.seconds,
    duration: fields.duration,
    size: fields.size,
    ratio: fields.ratio,
    resolution: fields.resolution || fields.resolution_name,
    watermark: fields.watermark,
    audio: fields.audio,
    generate_audio: fields.generate_audio,
    mode: fields.mode,
    reference_task_type: fields.reference_task_type,
    metadata: fields.metadata,
  };
  if (typeof raw.metadata === "string" && trimmed(raw.metadata)) {
    try {
      raw.metadata = JSON.parse(raw.metadata);
    } catch (error) {
      throw new Error("metadata must be a JSON object string");
    }
  }
  if (raw.metadata !== undefined && (typeof raw.metadata !== "object" || Array.isArray(raw.metadata))) {
    throw new Error("metadata must be a JSON object string");
  }
  const metadata = objectValue(raw.metadata, "metadata");
  const parameters = Object.assign({}, objectValue(metadata.parameters, "metadata.parameters"));
  if (trimmed(raw.resolution)) parameters.resolution = raw.resolution;
  if (trimmed(raw.ratio)) parameters.ratio = raw.ratio;
  if (trimmed(raw.seconds)) parameters.duration = raw.seconds;
  if (trimmed(raw.duration)) parameters.duration = raw.duration;
  if (raw.generate_audio !== undefined && raw.generate_audio !== "") parameters.audio = raw.generate_audio;
  else if (raw.audio !== undefined && raw.audio !== "") parameters.audio = raw.audio;
  if (raw.watermark !== undefined && raw.watermark !== "") parameters.watermark = raw.watermark;
  if (raw.reference_task_type !== undefined && raw.reference_task_type !== "") parameters.reference_task_type = raw.reference_task_type;
  raw.parameters = parameters;

  const firstFrameFile = (groups.first_frame || [])[0];
  const lastFrameFile = (groups.last_frame || [])[0];
  // Canvas posts both image[] and images; pick one repeated field, not both.
  const imageFiles = groups["image[]"] && groups["image[]"].length ? groups["image[]"] : groups.images || [];
  const videoFiles = (groups["video[]"] || []).concat(groups.videos || []);
  const audioFiles = (groups["audio[]"] || []).concat(groups.audios || []);

  const media = [];
  if (firstFrameFile) media.push(mediaEntry("first_frame", filePlaceholder(firstFrameFile, "image")));
  if (lastFrameFile) media.push(mediaEntry("last_frame", filePlaceholder(lastFrameFile, "image")));
  if (!firstFrameFile && !lastFrameFile) {
    const mode = trimmed(raw.mode).toLowerCase();
    const frames = mode === "frames" || (!mode && imageFiles.length <= 2 && !videoFiles.length && !audioFiles.length);
    imageFiles.forEach(function (file, index) {
      const type = frames ? (index === 0 ? "first_frame" : index === 1 ? "last_frame" : "reference_image") : "reference_image";
      media.push(mediaEntry(type, filePlaceholder(file, "image")));
    });
  }
  if (videoFiles.length) throw new Error("HappyWan reference videos must be public http(s) URLs; upload the file to public storage or pass video_url");
  for (const field of ["video_url", "video_urls", "videos_url"]) {
    if (fields[field] === undefined || fields[field] === "") continue;
    let list = fields[field];
    if (typeof list === "string" && /^\s*\[/.test(list)) {
      try {
        list = JSON.parse(list);
      } catch (error) {
        throw new Error(field + " must be a URL or a JSON array of URLs");
      }
    }
    normalizeMediaInput(list, "reference_video").forEach(function (item) {
      media.push(item);
    });
  }
  for (const file of audioFiles) media.push(mediaEntry("reference_audio", filePlaceholder(file, "audio")));
  for (const field of ["audio_url", "audio_urls"]) {
    if (fields[field] === undefined || fields[field] === "") continue;
    normalizeMediaInput(fields[field], "reference_audio").forEach(function (item) {
      media.push(item);
    });
  }
  const metadataInput = objectValue(metadata.input, "metadata.input");
  if (Array.isArray(metadataInput.media)) normalizeMediaInput(metadataInput.media, "reference_image").forEach(function (item) {
    media.push(item);
  });
  raw.media = media;
  return raw;
}

function parseContentItems(content, raw) {
  const media = [];
  let prompt = trimmed(raw.prompt);
  for (const item of arrayValue(content)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    if (item.type === "text") {
      if (!prompt) prompt = trimmed(item.text);
      continue;
    }
    if (item.type === "image_url") {
      const image = typeof item.image_url === "string" ? item.image_url : (item.image_url || {}).url;
      const role = trimmed(item.role || (item.image_url || {}).role);
      const type = role === "first_frame" || role === "last_frame" ? role : role === "reference_image" ? role : "reference_image";
      media.push(mediaEntry(type, image));
      continue;
    }
    if (item.type === "video_url") {
      const video = typeof item.video_url === "string" ? item.video_url : (item.video_url || {}).url;
      media.push(mediaEntry("reference_video", video));
      continue;
    }
    if (item.type === "audio_url") {
      const audio = typeof item.audio_url === "string" ? item.audio_url : (item.audio_url || {}).url;
      media.push(mediaEntry("reference_audio", audio));
    }
  }
  raw.prompt = prompt;
  raw.media = (raw.media || []).concat(media);
}

function decodeJson(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("JSON object required");
  const metadata = objectValue(value.metadata, "metadata");
  const nativeInput = objectValue(value.input, "input");
  const raw = {
    prompt: value.prompt !== undefined ? value.prompt : nativeInput.prompt,
    seconds: value.seconds,
    duration: value.duration,
    size: value.size,
    ratio: value.ratio,
    resolution: value.resolution,
    watermark: value.watermark,
    audio: value.audio,
    generate_audio: value.generate_audio,
    mode: value.mode,
    reference_task_type: value.reference_task_type,
    metadata: metadata,
    media: [],
  };

  if (Array.isArray(nativeInput.media)) raw.media = raw.media.concat(normalizeMediaInput(nativeInput.media, "reference_image"));
  if (Array.isArray(value.media)) raw.media = raw.media.concat(normalizeMediaInput(value.media, "reference_image"));
  if (Array.isArray(metadata.content)) parseContentItems(metadata.content, raw);

  const nativeParameters = objectValue(value.parameters, "parameters");
  const metadataParameters = objectValue(metadata.parameters, "metadata.parameters");
  const metadataInput = objectValue(metadata.input, "metadata.input");
  raw.parameters = Object.assign({}, nativeParameters, metadataParameters);
  if (raw.resolution !== undefined) raw.parameters.resolution = raw.resolution;
  else if (raw.parameters.resolution === undefined && metadata.resolution !== undefined) raw.parameters.resolution = metadata.resolution;
  if (raw.ratio !== undefined) raw.parameters.ratio = raw.ratio;
  else if (raw.parameters.ratio === undefined && metadata.ratio !== undefined) raw.parameters.ratio = metadata.ratio;
  if (raw.seconds !== undefined) raw.parameters.duration = raw.seconds;
  if (raw.duration !== undefined) raw.parameters.duration = raw.duration;
  else if (raw.parameters.duration === undefined && metadata.duration !== undefined) raw.parameters.duration = metadata.duration;
  if (raw.generate_audio !== undefined) raw.parameters.audio = raw.generate_audio;
  else if (raw.audio !== undefined) raw.parameters.audio = raw.audio;
  else if (raw.parameters.audio === undefined && metadata.generate_audio !== undefined) raw.parameters.audio = metadata.generate_audio;
  if (raw.watermark !== undefined) raw.parameters.watermark = raw.watermark;
  else if (raw.parameters.watermark === undefined && metadata.watermark !== undefined) raw.parameters.watermark = metadata.watermark;
  if (raw.reference_task_type !== undefined) raw.parameters.reference_task_type = raw.reference_task_type;

  const images = arrayValue(value.images).concat(arrayValue(value.image)).concat(arrayValue(value.input_reference));
  if (images.length) {
    const frames = trimmed(raw.mode).toLowerCase() === "frames" || (!trimmed(raw.mode) && images.length <= 2 && raw.media.length === 0);
    images.forEach(function (image, index) {
      const type = frames ? (index === 0 ? "first_frame" : index === 1 ? "last_frame" : "reference_image") : "reference_image";
      raw.media.push(mediaEntry(type, entryUrl(image)));
    });
  }
  if (value.first_frame_url !== undefined) raw.media.push(mediaEntry("first_frame", value.first_frame_url));
  if (value.last_frame_url !== undefined) raw.media.push(mediaEntry("last_frame", value.last_frame_url));
  const videos = arrayValue(value.videos).concat(arrayValue(value.video_url));
  for (const video of videos) raw.media.push(mediaEntry("reference_video", entryUrl(video)));
  const audios = arrayValue(value.audios).concat(arrayValue(value.audio_url));
  for (const audio of audios) raw.media.push(mediaEntry("reference_audio", entryUrl(audio)));
  if (Array.isArray(metadataInput.media)) raw.media = raw.media.concat(normalizeMediaInput(metadataInput.media, "reference_image"));
  return raw;
}

function normalize(raw, ctx) {
  const model = trimmed(ctx.model || raw.model);
  const profile = modelProfile(model);
  const parameters = Object.assign({}, raw.parameters || {});
  const media = raw.media || [];

  const counts = {};
  for (const item of media) {
    counts[item.type] = (counts[item.type] || 0) + 1;
    if (counts[item.type] > LIMITS[item.type]) throw new Error("too many " + item.type + " entries; at most " + LIMITS[item.type]);
  }
  const frames = (counts.first_frame || 0) + (counts.last_frame || 0);
  const references = (counts.reference_image || 0) + (counts.reference_video || 0) + (counts.reference_audio || 0);
  if (frames && references) throw new Error("first/last frame media cannot be combined with reference media");

  let taskType = trimmed(parameters.reference_task_type).toLowerCase();
  if (!taskType) taskType = references ? "reference" : "auto";
  if (TASK_TYPES.indexOf(taskType) < 0) throw new Error("reference_task_type must be one of " + TASK_TYPES.join(", "));
  if ((taskType === "edit" || taskType === "extend") && !counts.reference_video) {
    throw new Error("HappyWan " + taskType + " requires a reference_video");
  }
  if (taskType === "extend" && (counts.reference_image || counts.reference_audio)) {
    throw new Error("HappyWan extend accepts only reference_video media");
  }

  const prompt = trimmed(raw.prompt);
  if (!prompt && !media.length) throw new Error("prompt or media is required");

  let resolution = normalizeResolution(parameters.resolution) || normalizeResolution(raw.size) || "1080P";
  if (profile.resolutions.indexOf(resolution) < 0) throw new Error(model + " resolution must be one of " + profile.resolutions.join(", "));
  let ratio = normalizeRatio(parameters.ratio) || normalizeRatio(raw.size) || "adaptive";
  if (RATIOS.indexOf(ratio) < 0) ratio = "adaptive";
  if (taskType === "edit" || taskType === "extend") ratio = "adaptive";

  const duration = normalizeDuration(parameters.duration, profile, taskType);
  const audio = boolValue(parameters.audio, true);
  const watermark = boolValue(parameters.watermark, false);

  return {
    model: model,
    prompt: prompt,
    media: media.map(function (item) {
      return { type: item.type, url: item.url };
    }),
    parameters: {
      reference_task_type: taskType,
      resolution: resolution,
      ratio: ratio,
      duration: duration,
      audio: audio,
      watermark: watermark,
    },
  };
}

export const protocols = {
  openai_video: {
    decodeRequest: function (ctx) {
      const body = ctx.body;
      if (!body || (body.kind !== "json" && body.kind !== "multipart")) throw new Error("JSON or multipart body required");
      const raw = body.kind === "json" ? decodeJson(body.value) : decodeMultipart(body);
      return {
        kind: "submit",
        model: ctx.model,
        action: raw.media && raw.media.length ? "image_to_video" : "text_to_video",
        requestBody: normalize(raw, ctx),
      };
    },
    render: function (ctx, task) {
      const data = task.data && typeof task.data === "object" && !Array.isArray(task.data) ? task.data : {};
      const output = data.output && typeof data.output === "object" ? data.output : {};
      const statusMap = {
        NOT_START: "queued",
        SUBMITTED: "queued",
        QUEUED: "queued",
        IN_PROGRESS: "in_progress",
        SUCCESS: "completed",
        FAILURE: "failed",
      };
      const status = statusMap[String(task.status || "").toUpperCase()] || "unknown";
      const result = {
        id: task.task_id,
        object: "video",
        model: task.properties ? task.properties.origin_model_name || "" : "",
        status: status,
        progress: Number(String(task.progress || "0").replace("%", "")) || 0,
        created_at: task.created_at,
        completed_at: task.updated_at,
      };
      if (status === "failed") {
        result.error = {
          code: output.code || "",
          message: output.message || task.fail_reason || "video generation failed",
        };
      }
      return result;
    },
  },
};

function apiBase(baseUrl) {
  let base = trimmed(baseUrl).replace(/\/+$/, "");
  if (/\/api\/v1$/i.test(base)) base = base.slice(0, -7);
  return base;
}

function submitUrl(baseUrl) {
  return apiBase(baseUrl) + "/api/v1/services/aigc/video-generation/video-synthesis";
}

function taskUrl(baseUrl, taskId) {
  return apiBase(baseUrl) + "/api/v1/tasks/" + encodeURIComponent(taskId);
}

export function buildSubmitRequest(ctx) {
  const req = ctx.requestBody;
  if (!req || typeof req !== "object" || Array.isArray(req)) throw new Error("invalid normalized request");
  const model = trimmed(ctx.upstreamModel || req.model);
  modelProfile(model);
  const parameters = req.parameters || {};
  const input = {};
  if (trimmed(req.prompt)) input.prompt = req.prompt;
  if (Array.isArray(req.media) && req.media.length) {
    input.media = req.media.map(function (item) {
      return { type: item.type, url: item.url };
    });
  }
  const headers = {
    Authorization: "Bearer " + ctx.apiKey,
    "Content-Type": "application/json",
    "X-DashScope-Async": "enable",
  };
  if ((req.media || []).some(function (item) { return typeof item.url === "string" && /^oss:\/\//i.test(item.url); })) {
    headers["X-DashScope-OssResourceResolve"] = "enable";
  }
  return {
    url: submitUrl(ctx.baseUrl),
    method: "POST",
    headers: headers,
    body: {
      model: model,
      input: input,
      parameters: {
        reference_task_type: parameters.reference_task_type,
        resolution: parameters.resolution,
        ratio: parameters.ratio,
        duration: parameters.duration,
        audio: parameters.audio,
        watermark: parameters.watermark,
      },
    },
    action: input.media && input.media.length ? "image_to_video" : "text_to_video",
    rewriteModel: model,
  };
}

export function parseSubmitResponse(ctx, resp) {
  const body = resp && resp.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("invalid HappyWan response");
  if (body.code) throw new Error(trimmed(body.code) + ": " + (trimmed(body.message) || "task submission failed"));
  const output = body.output && typeof body.output === "object" ? body.output : {};
  const taskId = trimmed(output.task_id);
  if (!taskId) throw new Error("task_id is empty");
  return { taskId: taskId, taskData: body };
}

export function buildQueryRequest(ctx) {
  return {
    url: taskUrl(ctx.baseUrl, ctx.taskId),
    method: "GET",
    headers: { Authorization: "Bearer " + ctx.apiKey, Accept: "application/json" },
  };
}

function videoUrlOf(output) {
  return trimmed(output.video_url) || trimmed((output.results || {}).video_url);
}

export function parseTaskResult(ctx, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { status: "UNKNOWN", reason: "invalid HappyWan response" };
  if (body.code && !body.output) return { status: "FAILURE", reason: trimmed(body.message) || trimmed(body.code) || "task query failed" };
  const output = body.output && typeof body.output === "object" ? body.output : {};
  const status = trimmed(output.task_status).toUpperCase();
  if (status === "PENDING") return { status: "QUEUED", progress: "10%" };
  if (status === "RUNNING") return { status: "IN_PROGRESS", progress: "50%" };
  if (status === "SUCCEEDED") {
    const url = videoUrlOf(output);
    if (!url) return { status: "FAILURE", reason: "HappyWan task succeeded without a video URL" };
    return { status: "SUCCESS", progress: "100%", url: url };
  }
  if (status === "FAILED" || status === "CANCELED" || status === "UNKNOWN") {
    const reason = trimmed(output.message) || trimmed(body.message) || ("HappyWan task " + status.toLowerCase());
    return { status: "FAILURE", reason: reason };
  }
  return { status: "UNKNOWN", reason: "unrecognized task_status: " + (status || "(empty)") };
}

export function extractUsage(ctx) {
  const req = ctx.requestBody || {};
  const parameters = req.parameters || {};
  const profile = modelProfile(trimmed(ctx.upstreamModel || req.model));
  const duration = normalizeDuration(parameters.duration, profile, parameters.reference_task_type);
  const hasVideo = Array.isArray(req.media) && req.media.some(function (item) {
    return item && item.type === "reference_video";
  });
  const outputSeconds = duration === -1 ? profile.maxDuration : duration;
  const inputSeconds = hasVideo ? profile.maxDuration : 0;
  return {
    seconds: inputSeconds + outputSeconds,
    input_seconds: inputSeconds,
    output_seconds: outputSeconds,
    resolution: normalizeResolution(parameters.resolution) || "1080P",
  };
}

export function extractUsageOnComplete(task, result, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  const usage = body.usage && typeof body.usage === "object" ? body.usage : null;
  if (!usage) return {};
  const input = numberValue(usage.input_video_duration);
  let output = numberValue(usage.output_video_duration);
  const total = numberValue(usage.duration);
  const facts = {};
  if (Number.isFinite(input) && input >= 0) facts.input_seconds = input;
  if (!Number.isFinite(output) && Number.isFinite(total) && total >= 0) {
    output = total - (Number.isFinite(input) && input >= 0 ? input : 0);
    if (output < 0) output = 0;
  }
  if (Number.isFinite(output) && output >= 0) facts.output_seconds = output;
  if (facts.input_seconds !== undefined || facts.output_seconds !== undefined) {
    facts.seconds = (facts.input_seconds || 0) + (facts.output_seconds || 0);
  }
  const resolution = resolutionFromSR(usage.SR);
  if (RESOLUTIONS.indexOf(resolution) >= 0) facts.resolution = resolution;
  return facts;
}

export function listArtifacts(task) {
  if (task.status !== "SUCCESS") return [];
  const data = task.data && typeof task.data === "object" ? task.data : {};
  const output = data.output && typeof data.output === "object" ? data.output : {};
  const artifacts = [];
  if (videoUrlOf(output)) artifacts.push({ key: "video", type: "video", mimeType: "video/mp4" });
  if (trimmed(output.last_frame_url)) artifacts.push({ key: "last_frame", type: "image", mimeType: "image/jpeg" });
  return artifacts;
}

export function buildContentRequest(ctx) {
  const data = ctx.data && typeof ctx.data === "object" ? ctx.data : {};
  const output = data.output && typeof data.output === "object" ? data.output : {};
  const url = ctx.artifactKey === "last_frame" ? trimmed(output.last_frame_url) : videoUrlOf(output);
  if (!url) throw new Error("artifact_not_found");
  return { url: url, method: ctx.clientRequest.method, credentialless: true };
}
