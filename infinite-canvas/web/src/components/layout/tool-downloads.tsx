import { Button, Dropdown } from "antd";
import { Bot, Download, FileArchive } from "lucide-react";
import { useTranslation } from "react-i18next";

export function ToolDownloads() {
    const { t } = useTranslation();
    const items = (["agent", "ffmpeg"] as const).flatMap((key) => {
        const tool = __TOOL_DOWNLOADS__[key];
        if (!tool) return [];
        const Icon = key === "agent" ? Bot : FileArchive;
        return [{
            key,
            style: { padding: 0 },
            label: (
                <a href={`${import.meta.env.BASE_URL}downloads/${tool.file}`} download={tool.name} className="flex items-center gap-3 px-3 py-2">
                    <Icon className="size-4" />
                    <span>
                        <span className="block font-medium">{key === "agent" ? "Canvas Agent Manager" : "FFmpeg 9.1 Essentials"}</span>
                        <span className="block text-xs opacity-65">
                            {key === "agent" ? t("topNav.agentEdition") : "Windows x64 · ZIP"} · {tool.size} MB
                        </span>
                    </span>
                </a>
            ),
        }];
    });
    if (!items.length) return null;
    return (
        <Dropdown menu={{ items }} placement="bottomRight" trigger={["click"]}>
            <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" icon={<Download className="size-4" />} title={t("common.download")} aria-label={t("common.download")} />
        </Dropdown>
    );
}
