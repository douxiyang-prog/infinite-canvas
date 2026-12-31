import { useEffect, useRef, useState, type ReactNode } from "react";
import { BookOpen, Bot, Download, FileArchive, Home, Images, Menu, PanelLeftClose, PanelLeftOpen, Plus, Redo2, Trash2, Undo2, Upload } from "lucide-react";
import { Button, Dropdown, Modal, Tooltip } from "antd";
import { useTranslation } from "react-i18next";

import { UserStatusActions } from "@/components/layout/user-status-actions";
import { ToolDownloads } from "@/components/layout/tool-downloads";
import { canvasThemes } from "@/lib/canvas-theme";
import { useCanvasSidePanelStore } from "@/stores/use-canvas-side-panel-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { DOCS_URL } from "@/constant/env";

export function CanvasTopBar({
    title,
    contextLabel,
    projectsLabel,
    titleDraft,
    isTitleEditing,
    onTitleDraftChange,
    onStartTitleEditing,
    onFinishTitleEditing,
    onCancelTitleEditing,
    canUndo,
    canRedo,
    onHome,
    onProjects,
    onCreateProject,
    onDeleteProject,
    onExportProject,
    onExportSelection,
    onImportImage,
    onImportCanvas,
    onOpenPlugins,
    onUndo,
    onRedo,
    agentOpen,
    compactAgentStatus,
    onToggleAgent,
    selectedCount,
}: {
    title: string;
    contextLabel?: string | null;
    projectsLabel?: string;
    titleDraft: string;
    isTitleEditing: boolean;
    onTitleDraftChange: (value: string) => void;
    onStartTitleEditing: () => void;
    onFinishTitleEditing: () => void;
    onCancelTitleEditing: () => void;
    canUndo: boolean;
    canRedo: boolean;
    onHome: () => void;
    onProjects: () => void;
    onCreateProject: () => void;
    onDeleteProject: () => void;
    onExportProject: () => void;
    onExportSelection: () => void;
    onImportImage: () => void;
    onImportCanvas: () => void;
    onOpenPlugins: () => void;
    onUndo: () => void;
    onRedo: () => void;
    agentOpen: boolean;
    compactAgentStatus: { connected: boolean; enabled: boolean; activity: string };
    onToggleAgent: () => void;
    selectedCount: number;
}) {
    const colorTheme = useThemeStore((state) => state.theme);
    const { t } = useTranslation();
    const theme = canvasThemes[colorTheme];
    const collectionLabel = projectsLabel || t("canvas.projects");
    const titleRef = useRef<HTMLDivElement>(null);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const sidePanelOpen = useCanvasSidePanelStore((state) => state.panelOpen);
    const toggleSidePanel = useCanvasSidePanelStore((state) => state.togglePanel);

    useEffect(() => {
        if (!isTitleEditing) return;
        const close = (event: PointerEvent) => {
            if (!titleRef.current?.contains(event.target as Node)) onFinishTitleEditing();
        };
        document.addEventListener("pointerdown", close, true);
        return () => document.removeEventListener("pointerdown", close, true);
    }, [isTitleEditing, onFinishTitleEditing]);

    return (
        <>
            <div className="pointer-events-none absolute left-0 right-0 top-0 z-50 flex h-16 items-center justify-between pl-1 pr-4">
                <div className="pointer-events-auto flex min-w-0 items-center gap-2">
                    <Tooltip title={sidePanelOpen ? t("canvas.collapsePanel") : t("canvas.expandPanel")}>
                        <button
                            type="button"
                            onClick={toggleSidePanel}
                            aria-label={sidePanelOpen ? t("canvas.collapsePanel") : t("canvas.expandPanel")}
                            className="grid size-7 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"
                            style={{ color: theme.node.text }}
                        >
                            {sidePanelOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
                        </button>
                    </Tooltip>
                    <Dropdown
                        trigger={["click"]}
                        menu={{
                            items: [
                                { key: "home", icon: <Home className="size-4" />, label: t("canvas.home"), onClick: onHome },
                                { key: "docs", icon: <BookOpen className="size-4" />, label: t("canvas.docs"), onClick: () => window.open(DOCS_URL, "_blank", "noopener,noreferrer") },
                                { key: "projects", icon: <Images className="size-4" />, label: collectionLabel, onClick: onProjects },
                                { type: "divider" },
                                { key: "new", icon: <Plus className="size-4" />, label: t("canvas.create"), onClick: onCreateProject },
                                { key: "delete", danger: true, icon: <Trash2 className="size-4" />, label: t("canvas.deleteCurrent"), onClick: onDeleteProject },
                                { type: "divider" },
                                { key: "import-assets", icon: <Upload className="size-4" />, label: t("canvas.importAsset"), onClick: onImportImage },
                                { key: "import-canvas", icon: <FileArchive className="size-4" />, label: t("canvas.importCanvasContent"), onClick: onImportCanvas },
                                { key: "export-current", icon: <Download className="size-4" />, label: t("canvas.exportCurrent"), onClick: onExportProject },
                                { key: "export-selected", icon: <Download className="size-4" />, label: t("canvas.exportSelectedContent"), onClick: onExportSelection, disabled: !selectedCount },
                                { type: "divider" },
                                { key: "undo", disabled: !canUndo, icon: <Undo2 className="size-4" />, label: <MenuLabel text={t("canvas.undo")} shortcut="⌘ Z" />, onClick: onUndo },
                                { key: "redo", disabled: !canRedo, icon: <Redo2 className="size-4" />, label: <MenuLabel text={t("canvas.redo")} shortcut="⌘ ⇧ Z / ⌘ Y" />, onClick: onRedo },
                            ],
                        }}
                    >
                        <button type="button" className="grid size-7 place-items-center rounded-full transition hover:bg-black/5 @min-[700px]:hidden dark:hover:bg-white/10" style={{ color: theme.node.text }} aria-label={t("canvas.openMenu")}>
                            <Menu className="size-4" />
                        </button>
                    </Dropdown>

                    <div ref={titleRef} className="flex min-w-0 items-center gap-2">
                        {contextLabel ? <span className="max-w-32 truncate text-xs opacity-50">{contextLabel} /</span> : null}
                        {isTitleEditing ? (
                            <input
                                autoFocus
                                value={titleDraft}
                                onChange={(event) => onTitleDraftChange(event.target.value)}
                                onBlur={onFinishTitleEditing}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") onFinishTitleEditing();
                                    if (event.key === "Escape") onCancelTitleEditing();
                                }}
                                className="max-w-[280px] bg-transparent p-0 text-left text-lg font-semibold tracking-normal outline-none"
                                style={{ color: theme.node.text }}
                            />
                        ) : (
                            <button
                                type="button"
                                className="max-w-[280px] truncate border-b border-dashed border-transparent text-left text-lg font-semibold tracking-normal transition hover:border-current"
                                onDoubleClick={onStartTitleEditing}
                                title={t("canvas.renameHint")}
                            >
                                {title}
                            </button>
                        )}
                    </div>
                    {agentOpen ? null : <CompactAgentStatus status={compactAgentStatus} onClick={onToggleAgent} />}
                    <span className="mx-1 hidden h-5 w-px shrink-0 @min-[700px]:block" style={{ background: theme.toolbar.border }} />
                    <div className="hidden min-w-0 items-center gap-0.5 @min-[700px]:flex @min-[1150px]:hidden" role="toolbar" aria-label={t("canvas.openMenu")}>
                        <CanvasMenuButton icon={<Home className="size-3.5" />} label={t("canvas.home")} onClick={onHome} iconOnly />
                        <CanvasMenuButton icon={<Images className="size-3.5" />} label={collectionLabel} onClick={onProjects} iconOnly />
                        <span className="mx-1 h-4 w-px shrink-0" style={{ background: theme.toolbar.border }} />
                        <CanvasMenuButton icon={<Plus className="size-3.5" />} label={t("canvas.toolbarCreate")} onClick={onCreateProject} iconOnly />
                        <CanvasMenuButton icon={<Trash2 className="size-3.5" />} label={t("canvas.toolbarDelete")} onClick={onDeleteProject} danger iconOnly />
                        <CanvasMenuButton icon={<Upload className="size-3.5" />} label={t("canvas.toolbarImportAsset")} onClick={onImportImage} iconOnly />
                        <CanvasMenuButton icon={<FileArchive className="size-3.5" />} label={t("canvas.toolbarImportCanvas")} onClick={onImportCanvas} iconOnly />
                        <CanvasExportMenu iconOnly canExportSelection={selectedCount > 0} onExportCurrent={onExportProject} onExportSelection={onExportSelection} />
                        <span className="mx-1 h-4 w-px shrink-0" style={{ background: theme.toolbar.border }} />
                        <CanvasMenuButton icon={<Undo2 className="size-3.5" />} label={t("canvas.undo")} onClick={onUndo} disabled={!canUndo} iconOnly />
                        <CanvasMenuButton icon={<Redo2 className="size-3.5" />} label={t("canvas.redo")} onClick={onRedo} disabled={!canRedo} iconOnly />
                    </div>
                    <div className="hidden min-w-0 items-center gap-0.5 @min-[1150px]:flex" role="toolbar" aria-label={t("canvas.openMenu")}>
                        <CanvasMenuButton icon={<Home className="size-3.5" />} label={t("canvas.home")} onClick={onHome} />
                        <CanvasMenuButton icon={<Images className="size-3.5" />} label={collectionLabel} onClick={onProjects} />
                        <span className="mx-1 h-4 w-px shrink-0" style={{ background: theme.toolbar.border }} />
                        <CanvasMenuButton icon={<Plus className="size-3.5" />} label={t("canvas.toolbarCreate")} onClick={onCreateProject} />
                        <CanvasMenuButton icon={<Trash2 className="size-3.5" />} label={t("canvas.toolbarDelete")} onClick={onDeleteProject} danger />
                        <CanvasMenuButton icon={<Upload className="size-3.5" />} label={t("canvas.toolbarImportAsset")} onClick={onImportImage} />
                        <CanvasMenuButton icon={<FileArchive className="size-3.5" />} label={t("canvas.toolbarImportCanvas")} onClick={onImportCanvas} />
                        <CanvasExportMenu canExportSelection={selectedCount > 0} onExportCurrent={onExportProject} onExportSelection={onExportSelection} />
                        <span className="mx-1 h-4 w-px shrink-0" style={{ background: theme.toolbar.border }} />
                        <CanvasMenuButton icon={<Undo2 className="size-3.5" />} label={t("canvas.undo")} onClick={onUndo} disabled={!canUndo} iconOnly />
                        <CanvasMenuButton icon={<Redo2 className="size-3.5" />} label={t("canvas.redo")} onClick={onRedo} disabled={!canRedo} iconOnly />
                    </div>
                </div>

                <div className="pointer-events-auto flex items-center gap-1.5">
                    <UserStatusActions variant="canvas" onOpenShortcuts={() => setShortcutsOpen(true)} onOpenPlugins={onOpenPlugins} />
                    <span className="h-6 w-px" style={{ background: theme.toolbar.border }} />
                    <ToolDownloads />
                    <Button
                        type="text"
                        className={`!h-10 !rounded-xl !font-medium ${agentOpen ? "!w-10 !min-w-10 !px-0" : "!px-3"}`}
                        style={{ background: agentOpen ? theme.toolbar.activeBg : theme.toolbar.panel, color: theme.node.text, boxShadow: "0 10px 30px rgba(28,25,23,.10)" }}
                        icon={<Bot className="size-4" />}
                        onClick={onToggleAgent}
                    >
                        {agentOpen ? null : "Agent"}
                    </Button>
                </div>
            </div>
            <Modal title={t("canvas.shortcuts")} open={shortcutsOpen} onCancel={() => setShortcutsOpen(false)} footer={null} centered>
                <div className="space-y-2 border-t pt-4 text-sm" style={{ borderColor: theme.node.stroke }}>
                    <Shortcut keys={["Ctrl / Space", t("canvas.shortcut.drag")]} value={t("canvas.shortcut.toggleTool")} />
                    <Shortcut keys={[t("canvas.shortcut.wheel")]} value={t("canvas.shortcut.zoom")} />
                    <Shortcut keys={[t("canvas.shortcut.zoomSlider")]} value={t("canvas.shortcut.preciseZoom")} />
                    <Shortcut keys={[t("canvas.shortcut.drag")]} value={t("canvas.shortcut.boxSelect")} />
                    <Shortcut keys={["Shift / Cmd", t("canvas.shortcut.click")]} value={t("canvas.shortcut.addSelection")} />
                    <Shortcut keys={["Ctrl / Cmd", "A"]} value={t("canvas.shortcut.selectAll")} />
                    <Shortcut keys={["Ctrl / Cmd", "C / V"]} value={t("canvas.shortcut.copyPaste")} />
                    <Shortcut keys={["Ctrl / Cmd", "G"]} value={t("canvas.shortcut.group")} />
                    <Shortcut keys={["Ctrl / Cmd", "Shift", "G"]} value={t("canvas.shortcut.ungroup")} />
                    <Shortcut keys={["Ctrl / Cmd", "Z"]} value={t("canvas.undo")} />
                    <Shortcut keys={["Ctrl / Cmd", "Shift", "Z"]} value={t("canvas.redo")} />
                    <Shortcut keys={["Ctrl / Cmd", "Y"]} value={t("canvas.redo")} />
                    <Shortcut keys={["Delete / Backspace"]} value={t("canvas.shortcut.delete")} />
                    <Shortcut keys={["Esc"]} value={t("canvas.shortcut.escape")} />
                    <Shortcut keys={[t("canvas.shortcut.dropMedia")]} value={t("canvas.shortcut.upload")} />
                </div>
            </Modal>
        </>
    );
}

function CanvasMenuButton({ icon, label, onClick, disabled = false, danger = false, iconOnly = false }: { icon: ReactNode; label: string; onClick: () => void; disabled?: boolean; danger?: boolean; iconOnly?: boolean }) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    return (
        <Tooltip title={label} mouseEnterDelay={0.35}>
            <button
                type="button"
                className={`flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs transition hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-35 dark:hover:bg-white/10 ${danger ? "text-red-600 dark:text-red-400" : ""} ${iconOnly ? "w-8" : ""}`}
                style={danger ? undefined : { color: theme.node.text }}
                onClick={onClick}
                disabled={disabled}
                aria-label={label}
            >
                {icon}
                {iconOnly ? null : <span>{label}</span>}
            </button>
        </Tooltip>
    );
}

function CanvasExportMenu({ canExportSelection, onExportCurrent, onExportSelection, iconOnly = false }: { canExportSelection: boolean; onExportCurrent: () => void; onExportSelection: () => void; iconOnly?: boolean }) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const { t } = useTranslation();
    const label = t("canvas.toolbarExport");
    return (
        <Dropdown
            trigger={["click"]}
            menu={{
                items: [
                    { key: "current", icon: <Download className="size-4" />, label: t("canvas.exportCurrent"), onClick: onExportCurrent },
                    { key: "selected", icon: <Download className="size-4" />, label: t("canvas.exportSelectedContent"), onClick: onExportSelection, disabled: !canExportSelection },
                ],
            }}
        >
            <button
                type="button"
                className={`flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs transition hover:bg-black/5 dark:hover:bg-white/10 ${iconOnly ? "w-8" : ""}`}
                style={{ color: theme.node.text }}
                aria-label={label}
            >
                <Download className="size-3.5" />
                {iconOnly ? null : <span>{label}</span>}
            </button>
        </Dropdown>
    );
}

function MenuLabel({ text, shortcut }: { text: string; shortcut: string }) {
    return (
        <span className="flex min-w-36 items-center justify-between gap-8">
            <span>{text}</span>
            <span className="text-xs opacity-45">{shortcut}</span>
        </span>
    );
}

function CompactAgentStatus({ status, onClick }: { status: { connected: boolean; enabled: boolean; activity: string }; onClick: () => void }) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const { t } = useTranslation();
    const label = status.connected ? t("canvas.agentConnected") : status.enabled ? t("canvas.agentConnecting", { activity: status.activity || t("canvas.connecting") }) : t("canvas.agentDisconnected");
    const dotColor = status.connected ? "#22c55e" : status.enabled ? "#f59e0b" : theme.node.muted;
    return (
        <button type="button" className="flex h-8 items-center gap-1.5 text-xs transition hover:opacity-75" style={{ color: status.connected ? "#16a34a" : status.enabled ? "#d97706" : theme.node.muted }} onClick={onClick} title={t("canvas.openAgent")}>
            <span className="size-2 rounded-full" style={{ background: dotColor }} />
            <span className="max-w-[140px] truncate">{label}</span>
        </button>
    );
}

function Shortcut({ keys, value }: { keys: string[]; value: string }) {
    return (
        <div className="grid grid-cols-[minmax(0,1fr)_120px] items-center gap-6 rounded-lg px-1 py-1.5">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                {keys.map((key, index) => (
                    <span key={`${key}-${index}`} className="flex items-center gap-1.5">
                        {index ? <span className="text-xs opacity-35">+</span> : null}
                        <kbd
                            className="min-w-9 rounded-md border px-2.5 py-1.5 text-center text-xs font-medium leading-none shadow-[inset_0_-1px_0_rgba(0,0,0,.08),0_1px_2px_rgba(0,0,0,.06)]"
                            style={{ borderColor: "rgba(120,113,108,.28)", background: "linear-gradient(#fff, rgba(245,245,244,.92))", color: "rgb(68,64,60)" }}
                        >
                            {key}
                        </kbd>
                    </span>
                ))}
            </span>
            <span className="text-right text-sm opacity-55">{value}</span>
        </div>
    );
}
