/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __TOOL_DOWNLOADS__: Record<"agent" | "ffmpeg", { name: string; file: string; size: number } | null>;
declare const __APP_RELEASES__: import("@/lib/release").ReleaseInfo[];

interface ImportMetaEnv {
    // Comma-separated local development plugin URLs, refetched on every startup without caching or persistence.
    readonly VITE_DEV_PLUGINS?: string;
    // Optional build-time analytics configuration, with one independent variable per provider.
    // GA4 measurement ID (G-XXXX)
    readonly VITE_ANALYTICS_GA4_ID?: string;
    // Baidu Analytics site ID
    readonly VITE_ANALYTICS_BAIDU_ID?: string;
    // Optional build-time brand configuration; container environment variables take priority.
    readonly VITE_COMPANY_NAME?: string;
    readonly VITE_COMPANY_LOGO_URL?: string;
}
