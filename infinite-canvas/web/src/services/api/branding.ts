import type { SpaceScene } from "@/constant/login-background";
import { apiRequest } from "@/services/api/auth";

export type BrandingInfo = {
    companyName: string | null;
    darkLogoUrl: string | null;
    loginBackground: LoginBackgroundMode;
    loginLogoOffsetX: number;
    loginLogoOffsetY: number;
    logoUrl: string | null;
    updatedAt: string | null;
};

export type LoginBackgroundMode = "original" | "nebula" | "silk" | SpaceScene | "space-random";
export type BrandingLogoVariant = "light" | "dark";

export const MAX_BRANDING_LOGO_BYTES = 2 * 1024 * 1024;
export const BRANDING_LOGO_TYPES = ["image/png", "image/jpeg", "image/webp"];
export const LOGIN_LOGO_OFFSET_LIMIT = 500;

export async function fetchBranding() {
    return apiRequest<BrandingInfo>("/api/branding");
}

export async function updateBrandingCompanyName(companyName: string) {
    return apiRequest<BrandingInfo>("/api/admin/branding", {
        method: "PATCH",
        body: JSON.stringify({ companyName }),
    });
}

export async function updateLoginBackground(loginBackground: LoginBackgroundMode) {
    return apiRequest<BrandingInfo>("/api/admin/branding/login-background", {
        method: "PATCH",
        body: JSON.stringify({ loginBackground }),
    });
}

export async function updateLoginLogoOffset(loginLogoOffsetX: number, loginLogoOffsetY: number) {
    return apiRequest<BrandingInfo>("/api/admin/branding/login-logo-offset", {
        method: "PATCH",
        body: JSON.stringify({ loginLogoOffsetX, loginLogoOffsetY }),
    });
}

export async function uploadBrandingLogo(file: File, variant: BrandingLogoVariant = "light") {
    return apiRequest<BrandingInfo>(variant === "dark" ? "/api/admin/branding/logo-dark" : "/api/admin/branding/logo", {
        method: "PUT",
        headers: { "Content-Type": file.type },
        body: file,
    });
}
