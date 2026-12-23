import type { ReviewItem, TimelineClip } from "./types";

const escapeXml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

function pathUrl(sourcePath: string) {
    let value = sourcePath.replace(/\\/g, "/");
    if (!value.startsWith("/")) value = `/${value}`;
    return `file://localhost${encodeURI(value).replace(/#/g, "%23").replace(/\?/g, "%3F")}`;
}

function rateTag(fps: number) {
    return `<rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`;
}

export function buildFcpXml({ name, clips, items, fps }: { name: string; clips: TimelineClip[]; items: ReviewItem[]; fps: number }) {
    const itemById = new Map(items.map((item) => [item.id, item]));
    const fileIds = new Map<string, string>();
    let fileIndex = 0;
    const total = Math.max(1, ...clips.map((clip) => clip.start + clip.duration));

    const clipXml = (clip: TimelineClip, audio: boolean) => {
        const item = itemById.get(clip.itemId);
        const sourcePath = clip.sourcePath || item?.sourcePath || "";
        const fileName = item?.name || clip.label || clip.itemId;
        const fileKey = sourcePath || `offline:${fileName}`;
        let fileId = fileIds.get(fileKey);
        if (!fileId) {
            fileIndex += 1;
            fileId = `file-${fileIndex}`;
            fileIds.set(fileKey, fileId);
        }
        const sourceDuration = Math.max(1, clip.inPoint + clip.duration);
        const fileXml = `<file id="${fileId}"><name>${escapeXml(fileName)}</name>${sourcePath ? `<pathurl>${escapeXml(pathUrl(sourcePath))}</pathurl>` : ""}${rateTag(fps)}<duration>${sourceDuration}</duration><media><video><samplecharacteristics><width>1920</width><height>1080</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance>${rateTag(fps)}</samplecharacteristics></video></media></file>`;
        return `<clipitem id="clipitem-${clip.id}"><name>${escapeXml(item?.title || clip.label || fileName)}</name><enabled>TRUE</enabled><duration>${sourceDuration}</duration>${rateTag(fps)}<start>${clip.start}</start><end>${clip.start + clip.duration}</end><in>${clip.inPoint}</in><out>${sourceDuration}</out>${clip.linkId ? `<infinite-canvas-link-id>${escapeXml(clip.linkId)}</infinite-canvas-link-id>` : ""}${fileXml}${audio ? "<sourcetrack><mediatype>audio</mediatype><trackindex>1</trackindex></sourcetrack>" : ""}</clipitem>`;
    };

    const videoTracks = (["V1", "V2", "V3"] as const).map(
        (track) =>
            `<track>${clips
                .filter((clip) => clip.track === track)
                .sort((a, b) => a.start - b.start)
                .map((clip) => clipXml(clip, false))
                .join("")}</track>`,
    );
    const audioTracks = (["A1", "A2"] as const).map(
        (track) =>
            `<track>${clips
                .filter((clip) => clip.track === track)
                .sort((a, b) => a.start - b.start)
                .map((clip) => clipXml(clip, true))
                .join("")}</track>`,
    );

    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="4">
  <sequence id="sequence-1">
    <name>${escapeXml(name)}</name>
    <duration>${total}</duration>
    ${rateTag(fps)}
    <media>
      <video>
        <format><samplecharacteristics><width>1920</width><height>1080</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance>${rateTag(fps)}</samplecharacteristics></format>
        ${videoTracks.join("\n        ")}
      </video>
      ${clips.some((clip) => clip.track === "A1" || clip.track === "A2") ? `<audio><format><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics></format>${audioTracks.join("")}</audio>` : ""}
    </media>
  </sequence>
</xmeml>
`;
}

export type ImportedFcpFile = { key: string; name: string; sourcePath: string; importKind: "video" | "image" | "audio" };
export type ImportedFcpClip = { fileKey: string; track: "V1" | "V2" | "V3" | "A1" | "A2"; start: number; duration: number; inPoint: number; label: string; linkId?: string };
export type ImportedFcpSequence = { name: string; clips: ImportedFcpClip[] };

const directChild = (parent: Element | null, tag: string) => (parent ? (Array.from(parent.children).find((child) => child.tagName.toLowerCase() === tag) ?? null) : null);
const directText = (parent: Element | null, tag: string) => directChild(parent, tag)?.textContent?.trim() || "";

function pathFromFileUrl(value: string) {
    if (!value) return "";
    let path = value.replace(/^file:\/\/[^/]*/i, "");
    try {
        path = decodeURIComponent(path);
    } catch {
        // keep the original path if it is not valid percent-encoding
    }
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
    if (/^[A-Za-z]:\//.test(path)) return path.replace(/\//g, "\\");
    if (path.startsWith("//")) return `\\${path.slice(2).replace(/\//g, "\\")}`;
    return path;
}

export function parseFcpXml(xmlText: string, fps: number): { sequences: ImportedFcpSequence[]; files: ImportedFcpFile[]; skipped: number } {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.getElementsByTagName("parsererror").length) throw new Error("XML 格式无法解析");
    const files = new Map<string, ImportedFcpFile>();
    const sequences: ImportedFcpSequence[] = [];
    let skipped = 0;

    for (const sequence of Array.from(doc.getElementsByTagName("sequence"))) {
        const media = directChild(sequence, "media");
        if (!media) continue;
        const sourceFps = Number(directText(sequence, "rate").match(/\d+(?:\.\d+)?/)?.[0]) || fps;
        const scale = fps / sourceFps;
        const clips: ImportedFcpClip[] = [];
        const video = directChild(media, "video");
        const videoTracks = video ? Array.from(video.children).filter((child) => child.tagName.toLowerCase() === "track") : [];
        const audio = directChild(media, "audio");
        const audioTracks = audio ? Array.from(audio.children).filter((child) => child.tagName.toLowerCase() === "track") : [];

        const addTrack = (track: Element, trackName: "V1" | "V2" | "V3" | "A1" | "A2", forceAudio: boolean) => {
            for (const clip of Array.from(track.children).filter((child) => child.tagName.toLowerCase() === "clipitem")) {
                const file = clip.getElementsByTagName("file")[0] ?? null;
                const fileName = clip.getElementsByTagName("name")[0]?.textContent?.trim() || directText(file, "name") || "media";
                const pathUrlValue = directText(file, "pathurl");
                const key = pathUrlValue || fileName;
                const sourcePath = pathFromFileUrl(pathUrlValue);
                if (!files.has(key)) {
                    const extension = fileName.split(".").pop()?.toLowerCase() || "";
                    const importKind = forceAudio || ["wav", "mp3", "aac", "m4a", "aif", "aiff", "flac"].includes(extension) ? "audio" : ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"].includes(extension) ? "image" : "video";
                    files.set(key, { key, name: fileName, sourcePath, importKind });
                }
                const start = Math.max(0, Math.round(Number(directText(clip, "start")) * scale));
                const end = Math.max(start + 1, Math.round(Number(directText(clip, "end")) * scale));
                clips.push({
                    fileKey: key,
                    track: trackName,
                    start,
                    duration: Math.max(1, end - start),
                    inPoint: Math.max(0, Math.round(Number(directText(clip, "in")) * scale)),
                    label: clip.getElementsByTagName("name")[0]?.textContent?.trim() || fileName,
                    linkId: directText(clip, "infinite-canvas-link-id") || undefined,
                });
            }
        };

        videoTracks.forEach((track, index) => {
            if (index < 3) addTrack(track, (["V1", "V2", "V3"] as const)[index], false);
            else skipped += Array.from(track.children).filter((child) => child.tagName.toLowerCase() === "clipitem").length;
        });
        audioTracks.forEach((track, index) => {
            if (index === 0) addTrack(track, "A1", true);
            else if (index === 1) addTrack(track, "A2", true);
            else skipped += Array.from(track.children).filter((child) => child.tagName.toLowerCase() === "clipitem").length;
        });

        if (clips.length) {
            sequences.push({ name: directText(sequence, "name") || "XML Timeline", clips });
        }
    }
    return { sequences, files: [...files.values()], skipped };
}
