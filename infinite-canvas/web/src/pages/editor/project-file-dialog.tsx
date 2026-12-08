import { useEffect, useState } from "react";
import { Button, Modal, Segmented } from "antd";
import { Download, FolderOpen, Save, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";

export function ProjectFileDialog({
    open,
    onClose,
    title,
    fileName,
    directoryName,
    dirty,
    onChooseDirectory,
    onSave,
    onSaveAs,
    onOpen,
    onExportXml,
    onImportXml,
}: {
    open: boolean;
    onClose: () => void;
    title: string;
    fileName: string;
    directoryName: string;
    dirty: boolean;
    onChooseDirectory: () => void;
    onSave: () => void;
    onSaveAs: () => void;
    onOpen: () => void;
    onExportXml: () => void;
    onImportXml: () => void;
}) {
    const { t } = useTranslation();
    const [format, setFormat] = useState<"project" | "xml">("project");

    useEffect(() => {
        if (open) setFormat("project");
    }, [open]);

    const run = (action: () => void) => {
        onClose();
        action();
    };

    return (
        <Modal open={open} title={t("editor.fileDialog.title")} footer={null} width={560} onCancel={onClose} destroyOnHidden>
            <div className="space-y-4">
                <div className="rounded-lg border border-stone-200 p-3 text-xs dark:border-stone-800">
                    <div className="truncate font-medium">{title}</div>
                    <div className="mt-1 text-stone-500">{fileName ? t("editor.fileDialog.currentFile", { name: fileName }) : t("editor.fileDialog.noFile")}</div>
                    <div className={dirty ? "mt-1 text-amber-600 dark:text-amber-400" : "mt-1 text-stone-500"}>{dirty ? t("editor.project.unsaved") : t("editor.project.saved")}</div>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-stone-200 p-2 text-xs dark:border-stone-800">
                    <div className="min-w-0">
                        <div className="text-stone-500">{t("editor.fileDialog.saveDirectory")}</div>
                        <div className="mt-0.5 truncate text-stone-700 dark:text-stone-200">{directoryName || t("editor.fileDialog.noDirectory")}</div>
                    </div>
                    <Button size="small" onClick={onChooseDirectory}>{t("editor.fileDialog.chooseDirectory")}</Button>
                </div>
                <Segmented
                    block
                    value={format}
                    options={[
                        { value: "project", label: t("editor.fileDialog.projectFormat") },
                        { value: "xml", label: t("editor.fileDialog.xmlFormat") },
                    ]}
                    onChange={(value) => setFormat(value as "project" | "xml")}
                />
                {format === "project" ? (
                    <div className="space-y-2">
                        <Button block icon={<Save className="size-4" />} onClick={() => run(onSave)}>
                            {t("editor.project.saveFile")}
                        </Button>
                        <Button block icon={<Save className="size-4" />} onClick={() => run(onSaveAs)}>
                            {t("editor.project.saveAs")}
                        </Button>
                        <Button block icon={<FolderOpen className="size-4" />} onClick={() => run(onOpen)}>
                            {t("editor.project.open")}
                        </Button>
                        <div className="text-[11px] leading-5 text-stone-400">{t("editor.fileDialog.projectHint")}</div>
                        <div className="text-[11px] leading-5 text-stone-400">{t("editor.fileDialog.directoryHint")}</div>
                    </div>
                ) : (
                    <div className="space-y-2">
                        <Button block icon={<Download className="size-4" />} onClick={() => run(onExportXml)}>
                            {t("editor.rough.exportXml")}
                        </Button>
                        <Button block icon={<Upload className="size-4" />} onClick={() => run(onImportXml)}>
                            {t("editor.local.importXml")}
                        </Button>
                        <div className="text-[11px] leading-5 text-stone-400">{t("editor.fileDialog.xmlHint")}</div>
                    </div>
                )}
            </div>
        </Modal>
    );
}
