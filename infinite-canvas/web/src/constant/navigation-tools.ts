import { Clapperboard, FileText, FolderKanban, ImagePlus, Images, Maximize2, MonitorPlay, Settings2, Video } from "lucide-react";

export const navigationTools = [
    {
        slug: "projects",
        icon: FolderKanban,
    },
    {
        slug: "canvas",
        icon: Maximize2,
    },
    {
        slug: "cgtw",
        icon: Clapperboard,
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
