import { createLucideIcon, FileText, FolderKanban, ImagePlus, Images, MonitorPlay, Settings2, Video, Workflow } from "lucide-react";

const CgtwCanvas = createLucideIcon("CgtwCanvas", [
    ["rect", { x: "2.5", y: "2.5", width: "19", height: "19", rx: "4", key: "frame" }],
    ["path", { d: "M9 17.2V6.8h3.6a3.3 3.3 0 0 1 0 6.6H9", key: "p" }],
]);

export const navigationTools = [
    {
        slug: "projects",
        icon: FolderKanban,
    },
    {
        slug: "canvas",
        icon: Workflow,
    },
    {
        slug: "cgtw",
        icon: CgtwCanvas,
    },
    {
        slug: "editor",
        icon: MonitorPlay,
    },
    {
        slug: "image",
        icon: ImagePlus,
    },
    {
        slug: "video",
        icon: Video,
    },
    {
        slug: "prompts",
        icon: FileText,
    },
    {
        slug: "assets",
        icon: Images,
    },
    {
        slug: "config",
        icon: Settings2,
        adminOnly: true,
    },
] as const;

export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];
