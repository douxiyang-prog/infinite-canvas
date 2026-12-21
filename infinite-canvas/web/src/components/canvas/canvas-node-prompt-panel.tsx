import { useEffect, useRef, useState } from "react";
import { ArrowUp, LoaderCircle, Maximize2, Minus, Plus } from "lucide-react";
import { Button, Modal, Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { ModelPicker } from "@/components/model-picker";
import { defaultConfig, resolveModelForCapability, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useCanvasEffectiveConfig } from "@/stores/canvas/use-canvas-image-preference-store";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasLensComboPopover } from "./canvas-lens-combo-popover";
import { CanvasPromptLibrary } from "./canvas-prompt-library";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasPromptChipInput, type CanvasPromptChipInputHandle } from "./canvas-prompt-chip-input";
import { CanvasVideoSettingsPopover } from "./canvas-video-settings-popover";
import { CanvasTextSettingsPopover } from "./canvas-text-settings-popover";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata } from "@/types/canvas";
import type { CanvasResourceReference } from "@/lib/canvas/canvas-resource-references";
import { CanvasNodeReferenceBar } from "./canvas-node-reference-bar";
import { NewApiGenerationCost } from "./new-api-generation-cost";
import { VoiceInputButton } from "@/components/ui/voice-input-button";

export type CanvasNodeGenerationMode = CanvasGenerationMode;

const PROMPT_FONT_SIZE_STORAGE_KEY = "canvas-prompt-font-size";
const PROMPT_FONT_SIZE_DEFAULT = 14;
const PROMPT_FONT_SIZE_MIN = 12;
const PROMPT_FONT_SIZE_MAX = 24;
const PROMPT_FONT_SIZE_STEP = 2;

function readPromptFontSize() {
    const size = Number(window.localStorage.getItem(PROMPT_FONT_SIZE_STORAGE_KEY));
    return Number.isFinite(size) && size >= PROMPT_FONT_SIZE_MIN && size <= PROMPT_FONT_SIZE_MAX ? Math.round(size) : PROMPT_FONT_SIZE_DEFAULT;
}

type CanvasNodePromptPanelProps = {
    node: CanvasNodeData;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onStop: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    nodes: CanvasNodeData[];
    connectedNodes?: CanvasNodeData[];
    onDisconnectReference?: (fromNodeId: string, toNodeId: string) => void;
    onStartReferenceSelection?: (nodeId: string) => void;
    onImageSettingsOpenChange?: (open: boolean) => void;
    smartSource?: { width?: number; height?: number } | null;
    modeOverride?: CanvasNodeGenerationMode; // Plugin nodes set their generation type through useBuiltinPanel.mode.
};

export function CanvasNodePromptPanel({
    node,
    nodes,
    isRunning,
    onPromptChange,
    onConfigChange,
    onGenerate,
    onStop,
    mentionReferences = [],
    connectedNodes = [],
    onDisconnectReference,
    onStartReferenceSelection,
    onImageSettingsOpenChange,
    smartSource,
    modeOverride,
}: CanvasNodePromptPanelProps) {
    const { t } = useTranslation();
    const globalConfig = useCanvasEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mode = modeOverride ?? defaultMode(node.type);
    const config = buildNodeConfig(globalConfig, node, mode);
    const hasTextContent = node.type === CanvasNodeType.Text && Boolean(node.metadata?.content?.trim());
    const hasImageContent = node.type === CanvasNodeType.Image && Boolean(node.metadata?.content);
    const isEditingExistingContent = hasTextContent || hasImageContent;
    const showLensCombo = mode === "image" || mode === "video";
    const referenceVideoSeconds = mentionReferences.reduce((sum, reference) => {
        if (reference.kind !== "video") return sum;
        const node = nodes.find((item) => item.id === reference.nodeId);
        const durationMs = Number(node?.metadata?.durationMs);
        return sum + (Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : 0);
    }, 0);
    const [prompt, setPrompt] = useState(node.metadata?.composerContent ?? node.metadata?.prompt ?? "");
    const [expanded, setExpanded] = useState(false);
    const [promptFontSize, setPromptFontSize] = useState(readPromptFontSize);
    const changePromptFontSize = (next: number) => {
        const size = Math.min(PROMPT_FONT_SIZE_MAX, Math.max(PROMPT_FONT_SIZE_MIN, next));
        setPromptFontSize(size);
        window.localStorage.setItem(PROMPT_FONT_SIZE_STORAGE_KEY, String(size));
    };
    const promptInputRef = useRef<CanvasPromptChipInputHandle>(null);
    const expandedPromptInputRef = useRef<CanvasPromptChipInputHandle>(null);

    // Restore prompts only when switching nodes; preserve the current input after generation on the same node.
    useEffect(() => {
        setPrompt(node.metadata?.composerContent ?? node.metadata?.prompt ?? "");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [node.id]);

    const updatePrompt = (value: string) => {
        setPrompt(value);
        if (isEditingExistingContent) onConfigChange(node.id, { composerContent: value });
        else onPromptChange(node.id, value);
    };

    const submit = () => {
        const text = prompt.trim();
        if (!text || isRunning) return;
        onGenerate(node.id, mode, text);
    };

    const openExpandedEditor = () => {
        setExpanded(true);
    };

    return (
        <div
            data-canvas-no-zoom
            className="rounded-2xl border p-3 shadow-2xl backdrop-blur"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <CanvasNodeReferenceBar
                nodeId={node.id}
                nodes={nodes}
                connectedNodes={connectedNodes}
                onDisconnect={onDisconnectReference}
                onStartSelection={onStartReferenceSelection}
                trailing={
                    <div className="flex min-w-0 shrink-0 items-center gap-2">
                        {showLensCombo ? (
                            <CanvasLensComboPopover
                                value={node.metadata?.lensCombo}
                                compact
                                placement="bottomRight"
                                buttonClassName="inline-flex h-7 max-w-[104px] items-center gap-1 rounded-full border px-2 text-[11px] transition hover:bg-black/5 dark:hover:bg-white/10"
                                onApply={(lensCombo, lensPrompt, lensPresetId) => onConfigChange(node.id, { lensCombo, lensPrompt, lensPresetId })}
                            />
                        ) : null}
                        <PromptFontSizeControl value={promptFontSize} onChange={changePromptFontSize} theme={theme} />
                    </div>
                }
            />
            <CanvasPromptChipInput
                ref={promptInputRef}
                value={prompt}
                references={mentionReferences}
                onChange={updatePrompt}
                onSubmit={submit}
                className="thin-scrollbar h-40 w-full cursor-text resize-none rounded-xl px-3 py-2 text-sm leading-5 outline-none"
                style={{ background: "transparent", color: theme.node.text, fontSize: `${promptFontSize}px`, lineHeight: `${Math.round(promptFontSize * 1.5)}px` }}
                placeholder={t(`canvas.promptPanel.${mode === "image" && hasImageContent ? "editImage" : mode === "text" && hasTextContent ? "editText" : mode}`)}
            />

            <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                    <Tooltip title={t("canvas.promptPanel.expandEditor")}>
                        <Button
                            type="text"
                            className="!h-8 !w-8 !min-w-8 shrink-0 !rounded-full !bg-transparent !p-0"
                            style={{ color: theme.node.text }}
                            icon={<Maximize2 className="size-3.5" />}
                            onClick={openExpandedEditor}
                            aria-label={t("canvas.promptPanel.expandEditor")}
                        />
                    </Tooltip>
                    <CanvasPromptLibrary onSelect={updatePrompt} />
                    {mode === "image" ? (
                        <>
                            <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="image" onMissingConfig={() => openConfigDialog(true)} className="max-w-[190px]" />
                            <CanvasImageSettingsPopover
                                config={config}
                                placement="topLeft"
                                buttonClassName="!h-10 !max-w-[170px] !justify-start !rounded-full !px-3"
                                onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value })}
                                onMissingConfig={() => openConfigDialog(true)}
                                onOpenChange={onImageSettingsOpenChange}
                                smartSource={smartSource}
                            />
                        </>
                    ) : mode === "video" ? (
                        <>
                            <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="video" onMissingConfig={() => openConfigDialog(true)} className="max-w-[188px]" />
                            <CanvasVideoSettingsPopover config={config} buttonClassName="!h-10 !max-w-[194px] !justify-start !rounded-full !px-3" onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))} />
                        </>
                    ) : mode === "audio" ? (
                        <>
                            <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="audio" onMissingConfig={() => openConfigDialog(true)} className="max-w-[190px]" />
                            <CanvasAudioSettingsPopover config={config} buttonClassName="!h-10 !max-w-[170px] !justify-start !rounded-full !px-3" onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))} />
                        </>
                    ) : (
                        <>
                            <ModelPicker config={config} value={config.model} onChange={(model) => onConfigChange(node.id, { model })} capability="text" onMissingConfig={() => openConfigDialog(true)} className="max-w-[190px]" />
                            <CanvasTextSettingsPopover
                                config={config}
                                count={node.metadata?.textCount || 1}
                                onConfigChange={(_, value) => onConfigChange(node.id, { reasoningEffort: value })}
                                onCountChange={(textCount) => onConfigChange(node.id, { textCount })}
                            />
                        </>
                    )}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1">
                    <VoiceInputButton
                        key={`${node.id}-inline`}
                        onText={(text) => promptInputRef.current?.insertText(text)}
                        placement="top"
                        className="!h-10 !w-10 !min-w-10"
                        style={{ color: theme.node.text }}
                        panelStyle={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                    />
                    <Button
                        type="primary"
                        className="!h-10 !w-16 !min-w-16 shrink-0 !rounded-full !px-2"
                        danger={isRunning}
                        disabled={!isRunning && !prompt.trim()}
                        onClick={() => (isRunning ? onStop(node.id) : submit())}
                        aria-label={t(isRunning ? "canvas.promptPanel.stopGeneration" : "canvas.promptPanel.generate")}
                    >
                        <span className="flex items-center gap-1">
                            {isRunning ? (
                                <>
                                    <LoaderCircle className="size-4 animate-spin" />
                                    <span className="text-xs font-medium">{t("canvas.promptPanel.stop")}</span>
                                </>
                            ) : (
                                <ArrowUp className="size-4" />
                            )}
                        </span>
                    </Button>
                </div>
            </div>
            <div className="mt-1 flex min-w-0 justify-end">
                <NewApiGenerationCost
                    config={config}
                    mode={mode}
                    count={Number(config.count) || 1}
                    hasVideoReference={mentionReferences.some((reference) => reference.kind === "video")}
                    referenceVideoSeconds={referenceVideoSeconds}
                    referenceImageCount={mentionReferences.filter((reference) => reference.kind === "image").length}
                />
            </div>
            <Modal title={t("canvas.promptPanel.editorTitle")} open={expanded} centered width={760} footer={null} onCancel={() => setExpanded(false)} destroyOnHidden>
                <div data-canvas-no-zoom className="pt-2" onWheelCapture={(event) => event.stopPropagation()}>
                    <CanvasNodeReferenceBar
                        nodeId={node.id}
                        nodes={nodes}
                        connectedNodes={connectedNodes}
                        onDisconnect={onDisconnectReference}
                        onStartSelection={(nodeId) => {
                            setExpanded(false);
                            onStartReferenceSelection?.(nodeId);
                        }}
                    />
                    <CanvasPromptChipInput
                        ref={expandedPromptInputRef}
                        value={prompt}
                        references={mentionReferences}
                        onChange={updatePrompt}
                        className="thin-scrollbar h-[52dvh] min-h-80 w-full cursor-text overflow-y-auto rounded-xl border p-4 text-[15px] leading-6 outline-none"
                        style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }}
                        placeholder={t(`canvas.promptPanel.${mode === "image" && hasImageContent ? "editImage" : mode === "text" && hasTextContent ? "editText" : mode}`)}
                    />
                    <div className="mt-2 flex justify-end">
                        <VoiceInputButton
                            key={`${node.id}-expanded`}
                            showLabel
                            onText={(text) => expandedPromptInputRef.current?.insertText(text)}
                            placement="top"
                            style={{ color: theme.node.text }}
                            panelStyle={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
                        />
                    </div>
                </div>
            </Modal>
        </div>
    );
}

function PromptFontSizeControl({ value, onChange, theme }: { value: number; onChange: (value: number) => void; theme: (typeof canvasThemes)[keyof typeof canvasThemes] }) {
    const { t } = useTranslation();
    const buttonClassName = "grid size-6 place-items-center rounded-full transition hover:bg-black/5 disabled:opacity-30 dark:hover:bg-white/10";
    return (
        <div className="flex shrink-0 items-center gap-1.5 font-normal" style={{ color: theme.node.muted }}>
            <span>{t("canvas.promptPanel.fontSize")}</span>
            <div className="flex h-6 items-center rounded-full border" style={{ borderColor: theme.toolbar.border, color: theme.node.text }}>
                <button
                    type="button"
                    className={buttonClassName}
                    disabled={value <= PROMPT_FONT_SIZE_MIN}
                    onClick={() => onChange(value - PROMPT_FONT_SIZE_STEP)}
                    title={t("canvas.nodeToolbar.decreaseFont")}
                    aria-label={t("canvas.nodeToolbar.decreaseFont")}
                >
                    <Minus className="size-3" />
                </button>
                <span className="w-5 text-center tabular-nums">{value}</span>
                <button
                    type="button"
                    className={buttonClassName}
                    disabled={value >= PROMPT_FONT_SIZE_MAX}
                    onClick={() => onChange(value + PROMPT_FONT_SIZE_STEP)}
                    title={t("canvas.nodeToolbar.increaseFont")}
                    aria-label={t("canvas.nodeToolbar.increaseFont")}
                >
                    <Plus className="size-3" />
                </button>
            </div>
        </div>
    );
}

function defaultMode(type: CanvasNodeData["type"]): CanvasNodeGenerationMode {
    return type === CanvasNodeType.Text ? "text" : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : "image";
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasNodeGenerationMode): AiConfig {
    return {
        ...globalConfig,
        model: resolveModelForCapability(globalConfig, node.metadata?.model, mode),
        reasoningEffort: node.metadata?.reasoningEffort || globalConfig.reasoningEffort || defaultConfig.reasoningEffort,
        quality: node.metadata?.quality || globalConfig.quality || defaultConfig.quality,
        size: node.metadata?.size || globalConfig.size || defaultConfig.size,
        background: node.metadata?.background ?? globalConfig.background ?? defaultConfig.background,
        videoSeconds: node.metadata?.seconds || globalConfig.videoSeconds || defaultConfig.videoSeconds,
        videoDurationMode: node.metadata?.videoDurationMode || globalConfig.videoDurationMode || defaultConfig.videoDurationMode,
        vquality: node.metadata?.vquality || globalConfig.vquality || defaultConfig.vquality,
        videoGenerateAudio: node.metadata?.generateAudio || globalConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoWatermark: node.metadata?.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark,
        videoMode: node.metadata?.videoMode || globalConfig.videoMode || defaultConfig.videoMode,
        audioVoice: node.metadata?.audioVoice || globalConfig.audioVoice || defaultConfig.audioVoice,
        audioFormat: node.metadata?.audioFormat || globalConfig.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node.metadata?.audioSpeed || globalConfig.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node.metadata?.audioInstructions || globalConfig.audioInstructions || defaultConfig.audioInstructions,
        count: String(node.metadata?.count || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
    };
}

function videoConfigPatch(key: keyof AiConfig, value: string): Partial<CanvasNodeMetadata> {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoDurationMode") return { videoDurationMode: value === "auto" ? "auto" : "fixed" };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoWatermark") return { watermark: value };
    if (key === "videoMode") return { videoMode: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string) {
    if (key === "audioVoice") return { audioVoice: value };
    if (key === "audioFormat") return { audioFormat: value };
    if (key === "audioSpeed") return { audioSpeed: value };
    return { audioInstructions: value };
}
