import { useEffect, useState } from "react";
import { App, Button, Modal } from "antd";
import { RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
    EDITOR_SHORTCUT_DEFS,
    EDITOR_SHORTCUT_GROUPS,
    formatShortcutKey,
    isMacPlatform,
    shortcutComboFromEvent,
    useEditorShortcutStore,
    type EditorShortcutActionId,
} from "./editor-shortcuts";

export function EditorShortcutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const keys = useEditorShortcutStore((state) => state.keys);
    const setKeys = useEditorShortcutStore((state) => state.setKeys);
    const resetAll = useEditorShortcutStore((state) => state.resetAll);
    const [recording, setRecording] = useState<EditorShortcutActionId | null>(null);
    const isMac = isMacPlatform();

    useEffect(() => {
        if (!open) setRecording(null);
    }, [open]);

    const assign = (id: EditorShortcutActionId, combos: string[]) => {
        const conflict = EDITOR_SHORTCUT_DEFS.find((def) => def.id !== id && keys[def.id].some((key) => combos.some((combo) => key.toLowerCase() === combo.toLowerCase())));
        if (conflict) {
            message.warning(t("editor.shortcuts.conflict", { action: t(conflict.labelKey) }));
            return;
        }
        setKeys(id, combos);
        setRecording(null);
    };

    useEffect(() => {
        if (!recording) return;
        const handler = (event: KeyboardEvent) => {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            if (event.key === "Escape") {
                setRecording(null);
                return;
            }
            const combo = shortcutComboFromEvent(event);
            if (!combo) return;
            assign(recording, [combo]);
        };
        window.addEventListener("keydown", handler, true);
        return () => window.removeEventListener("keydown", handler, true);
    }, [keys, message, recording, setKeys, t]);

    return (
        <Modal
            title={t("editor.shortcuts.title")}
            open={open}
            onCancel={() => {
                setRecording(null);
                onClose();
            }}
            footer={null}
            width="min(620px, calc(100vw - 32px))"
            centered
            destroyOnHidden
        >
            <div className="space-y-3">
                <p className="text-xs text-stone-500">{t("editor.shortcuts.description")}</p>
                <div className="thin-scrollbar max-h-[60vh] space-y-3 overflow-auto pr-1">
                    {EDITOR_SHORTCUT_GROUPS.map((group) => (
                        <div key={group.id}>
                            <div className="mb-1 text-xs font-semibold text-stone-500">{t(group.titleKey)}</div>
                            <div className="space-y-0.5 rounded-lg border border-stone-500/20 p-1">
                                {EDITOR_SHORTCUT_DEFS.filter((def) => def.group === group.id).map((def) => {
                                    const editing = recording === def.id;
                                    const actionKeys = keys[def.id] || [];
                                    const isDefault = actionKeys.join("|") === def.defaultKeys.join("|");
                                    return (
                                        <div key={def.id} className="flex items-center justify-between gap-2 rounded px-2 py-1 text-xs hover:bg-black/5 dark:hover:bg-white/10">
                                            <span className="min-w-0 truncate">{t(def.labelKey)}</span>
                                            <div className="flex shrink-0 items-center gap-1.5">
                                                {editing ? (
                                                    <span className="text-[11px] text-amber-500">{t("editor.shortcuts.recording")}</span>
                                                ) : (
                                                    actionKeys.map((key) => (
                                                        <kbd key={key} className="editor-shortcut">
                                                            {formatShortcutKey(key, isMac)}
                                                        </kbd>
                                                    ))
                                                )}
                                                <button
                                                    type="button"
                                                    className="rounded px-1.5 py-0.5 text-[11px] text-amber-600 hover:bg-amber-500/10 dark:text-amber-400"
                                                    onClick={() => setRecording(editing ? null : def.id)}
                                                >
                                                    {editing ? t("common.cancel") : t("editor.shortcuts.edit")}
                                                </button>
                                                {!isDefault ? (
                                                    <button type="button" className="rounded px-1.5 py-0.5 text-[11px] text-stone-500 hover:bg-black/5 dark:hover:bg-white/10" onClick={() => assign(def.id, [...def.defaultKeys])}>
                                                        {t("editor.shortcuts.reset")}
                                                    </button>
                                                ) : null}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
                <div className="flex items-center justify-between">
                    <Button icon={<RotateCcw className="size-3.5" />} onClick={resetAll}>
                        {t("editor.shortcuts.resetAll")}
                    </Button>
                    <Button type="primary" onClick={onClose}>
                        {t("editor.shortcuts.done")}
                    </Button>
                </div>
            </div>
        </Modal>
    );
}
