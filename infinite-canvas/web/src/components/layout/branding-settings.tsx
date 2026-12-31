import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, RotateCcw, Shuffle, Save, UploadCloud } from "lucide-react";
import { useEffect, useState } from "react";
import { App, Button, Form, Input, InputNumber, Upload } from "antd";
import type { UploadProps } from "antd";
import { useTranslation } from "react-i18next";

import { isSpaceScene, spaceImages } from "@/constant/login-background";
import { BrandLogo } from "@/components/layout/brand-logo";
import {
    BRANDING_LOGO_TYPES,
    LOGIN_LOGO_OFFSET_LIMIT,
    MAX_BRANDING_LOGO_BYTES,
    updateBrandingCompanyName,
    updateLoginBackground,
    updateLoginLogoOffset,
    uploadBrandingLogo,
    type BrandingLogoVariant,
    type LoginBackgroundMode,
} from "@/services/api/branding";
import { useBrandingStore } from "@/stores/use-branding-store";
import { cn } from "@/lib/utils";

type BrandingValues = {
    companyName: string;
};

function clampLogoOffset(value: number) {
    return Math.min(LOGIN_LOGO_OFFSET_LIMIT, Math.max(-LOGIN_LOGO_OFFSET_LIMIT, Math.round(value)));
}

function isDefaultLogo(url: string) {
    return url === "/logo.svg" || url === "/brand/logo.svg";
}

export function BrandingSettings() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [form] = Form.useForm<BrandingValues>();
    const companyName = useBrandingStore((state) => state.companyName);
    const darkLogoUrl = useBrandingStore((state) => state.darkLogoUrl);
    const logoUrl = useBrandingStore((state) => state.logoUrl);
    const loginBackground = useBrandingStore((state) => state.loginBackground);
    const loginLogoOffsetX = useBrandingStore((state) => state.loginLogoOffsetX);
    const loginLogoOffsetY = useBrandingStore((state) => state.loginLogoOffsetY);
    const applyBranding = useBrandingStore((state) => state.applyBranding);
    const [savingName, setSavingName] = useState(false);
    const [savingBackground, setSavingBackground] = useState(false);
    const [savingLogoOffset, setSavingLogoOffset] = useState(false);
    const [uploadingLogo, setUploadingLogo] = useState<BrandingLogoVariant | null>(null);
    const [logoOffsetX, setLogoOffsetX] = useState(loginLogoOffsetX);
    const [logoOffsetY, setLogoOffsetY] = useState(loginLogoOffsetY);

    useEffect(() => {
        form.setFieldsValue({ companyName });
    }, [companyName, form]);

    useEffect(() => {
        setLogoOffsetX(loginLogoOffsetX);
        setLogoOffsetY(loginLogoOffsetY);
    }, [loginLogoOffsetX, loginLogoOffsetY]);

    const saveCompanyName = async ({ companyName: value }: BrandingValues) => {
        setSavingName(true);
        try {
            applyBranding(await updateBrandingCompanyName(value.trim()));
            message.success(t("branding.nameUpdated"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("branding.nameSaveFailed"));
        } finally {
            setSavingName(false);
        }
    };

    const logoUploadHandler =
        (variant: BrandingLogoVariant): UploadProps["beforeUpload"] =>
        async (file) => {
            if (!BRANDING_LOGO_TYPES.includes(file.type)) {
                message.error(t("branding.logoTypeInvalid"));
                return Upload.LIST_IGNORE;
            }
            if (file.size > MAX_BRANDING_LOGO_BYTES) {
                message.error(t("branding.logoTooLarge"));
                return Upload.LIST_IGNORE;
            }
            setUploadingLogo(variant);
            try {
                applyBranding(await uploadBrandingLogo(file, variant));
                message.success(variant === "dark" ? t("branding.logoUpdatedDark") : t("branding.logoUpdatedLight"));
            } catch (error) {
                message.error(error instanceof Error ? error.message : t("branding.logoUploadFailed"));
            } finally {
                setUploadingLogo(null);
            }
            return Upload.LIST_IGNORE;
        };

    const backgroundNames: Record<LoginBackgroundMode, string> = {
        sunrise: t("branding.sunrise"),
        galaxy: t("branding.galaxy"),
        aurora: t("branding.aurora"),
        rings: t("branding.rings"),
        "rings-classic": t("branding.ringsClassic"),
        original: t("branding.backgroundOriginal"),
        nebula: t("branding.backgroundNebula"),
        silk: t("branding.backgroundSilk"),
        "space-random": t("branding.spaceRandom"),
    };

    const saveLoginBackground = async (value: LoginBackgroundMode) => {
        if (value === loginBackground) return;
        setSavingBackground(true);
        try {
            applyBranding(await updateLoginBackground(value));
            message.success(t("branding.backgroundSaved", { name: backgroundNames[value] }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("branding.backgroundSaveFailed"));
        } finally {
            setSavingBackground(false);
        }
    };

    const saveLogoOffset = async () => {
        setSavingLogoOffset(true);
        try {
            applyBranding(await updateLoginLogoOffset(logoOffsetX, logoOffsetY));
            message.success(t("branding.offsetSaved"));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("branding.offsetSaveFailed"));
        } finally {
            setSavingLogoOffset(false);
        }
    };

    const nudgeLogo = (deltaX: number, deltaY: number) => {
        setLogoOffsetX((value) => clampLogoOffset(value + deltaX));
        setLogoOffsetY((value) => clampLogoOffset(value + deltaY));
    };

    return (
        <div className="space-y-5">
            <div className="grid auto-rows-max items-start gap-5 md:grid-cols-2">
                <div className="space-y-5">
                    <section className="rounded-xl border border-stone-200 p-5 dark:border-stone-800">
                        <h2 className="text-base font-medium">{t("branding.companyNameTitle")}</h2>
                        <p className="mt-1 text-sm text-stone-500">{t("branding.companyNameDescription")}</p>
                        <Form form={form} layout="vertical" requiredMark={false} onFinish={(values) => void saveCompanyName(values)} className="mt-5">
                            <Form.Item
                                label={t("branding.nameLabel")}
                                name="companyName"
                                rules={[
                                    { required: true, whitespace: true, message: t("branding.nameRequired") },
                                    { max: 100, message: t("branding.nameMax") },
                                ]}
                            >
                                <Input size="large" maxLength={100} showCount />
                            </Form.Item>
                            <Button type="primary" htmlType="submit" loading={savingName} icon={<Save className="size-4" />}>
                                {t("branding.saveName")}
                            </Button>
                        </Form>
                    </section>

                    <section className="rounded-xl border border-stone-200 p-5 dark:border-stone-800">
                        <h2 className="text-base font-medium">{t("branding.logoOffsetTitle")}</h2>
                        <p className="mt-1 text-sm text-stone-500">{t("branding.logoOffsetDescription")}</p>
                        <div className="mt-5 grid gap-4 sm:grid-cols-2">
                            <label className="text-sm text-stone-600 dark:text-stone-300">
                                {t("branding.horizontalOffset")}
                                <InputNumber
                                    className="mt-2 !w-full"
                                    value={logoOffsetX}
                                    min={-LOGIN_LOGO_OFFSET_LIMIT}
                                    max={LOGIN_LOGO_OFFSET_LIMIT}
                                    precision={0}
                                    addonAfter="px"
                                    onChange={(value) => setLogoOffsetX(clampLogoOffset(Number(value ?? 0)))}
                                />
                            </label>
                            <label className="text-sm text-stone-600 dark:text-stone-300">
                                {t("branding.verticalOffset")}
                                <InputNumber
                                    className="mt-2 !w-full"
                                    value={logoOffsetY}
                                    min={-LOGIN_LOGO_OFFSET_LIMIT}
                                    max={LOGIN_LOGO_OFFSET_LIMIT}
                                    precision={0}
                                    addonAfter="px"
                                    onChange={(value) => setLogoOffsetY(clampLogoOffset(Number(value ?? 0)))}
                                />
                            </label>
                        </div>
                        <div className="relative mt-4 h-20 overflow-hidden rounded-lg border border-stone-200 bg-[radial-gradient(rgba(120,113,108,.22)_1px,transparent_1px)] [background-size:12px_12px] dark:border-stone-800">
                            <span className="absolute inset-y-0 left-1/2 w-px bg-stone-300 dark:bg-stone-700" />
                            <span className="absolute inset-x-0 top-1/2 h-px bg-stone-300 dark:bg-stone-700" />
                            <span className="absolute left-3 top-2 rounded bg-background/80 px-1.5 py-0.5 text-xs text-stone-500">
                                X {logoOffsetX}px · Y {logoOffsetY}px
                            </span>
                            <div className="absolute left-1/2 top-1/2" style={{ transform: `translate(calc(-50% + ${logoOffsetX}px), calc(-50% + ${logoOffsetY}px))` }}>
                                <BrandLogo className="h-10 w-auto max-w-32" />
                            </div>
                        </div>
                        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex gap-1.5">
                                <Button size="small" title={t("branding.nudgeUp")} aria-label={t("branding.nudgeUp")} icon={<ArrowUp className="size-4" />} onClick={() => nudgeLogo(0, -1)} />
                                <Button size="small" title={t("branding.nudgeDown")} aria-label={t("branding.nudgeDown")} icon={<ArrowDown className="size-4" />} onClick={() => nudgeLogo(0, 1)} />
                                <Button size="small" title={t("branding.nudgeLeft")} aria-label={t("branding.nudgeLeft")} icon={<ArrowLeft className="size-4" />} onClick={() => nudgeLogo(-1, 0)} />
                                <Button size="small" title={t("branding.nudgeRight")} aria-label={t("branding.nudgeRight")} icon={<ArrowRight className="size-4" />} onClick={() => nudgeLogo(1, 0)} />
                            </div>
                            <div className="flex gap-2">
                                <Button
                                    icon={<RotateCcw className="size-4" />}
                                    onClick={() => {
                                        setLogoOffsetX(0);
                                        setLogoOffsetY(0);
                                    }}
                                >
                                    {t("branding.resetOffset")}
                                </Button>
                                <Button type="primary" loading={savingLogoOffset} icon={<Save className="size-4" />} onClick={() => void saveLogoOffset()}>
                                    {t("branding.saveOffset")}
                                </Button>
                            </div>
                        </div>
                    </section>
                </div>

                <section className="rounded-xl border border-stone-200 p-5 dark:border-stone-800">
                    <h2 className="text-base font-medium">{t("branding.logoTitle")}</h2>
                    <p className="mt-1 text-sm text-stone-500">{t("branding.logoDescription")}</p>
                    <div className="mt-5 grid gap-4 lg:grid-cols-2">
                        <div className="space-y-3">
                            <div>
                                <h3 className="text-sm font-medium">{t("branding.lightLogo")}</h3>
                                <p className="mt-0.5 text-xs text-stone-500">{t("branding.lightLogoHint")}</p>
                            </div>
                            <div className="flex min-h-24 items-center justify-center rounded-lg border border-dashed border-stone-300 bg-white p-4">
                                <img src={logoUrl} alt="" aria-hidden className="h-12 max-w-full object-contain" />
                            </div>
                            <Upload.Dragger className="!block h-40" accept="image/png,image/jpeg,image/webp" maxCount={1} showUploadList={false} beforeUpload={logoUploadHandler("light")} disabled={uploadingLogo !== null}>
                                <p className="ant-upload-drag-icon">
                                    <UploadCloud className="mx-auto size-5 text-stone-500" />
                                </p>
                                <p className="ant-upload-text">{uploadingLogo === "light" ? t("branding.uploading") : t("branding.uploadLight")}</p>
                                <p className="ant-upload-hint">{t("branding.uploadHint")}</p>
                            </Upload.Dragger>
                        </div>
                        <div className="space-y-3">
                            <div>
                                <h3 className="text-sm font-medium">{t("branding.darkLogo")}</h3>
                                <p className="mt-0.5 text-xs text-stone-500">{t("branding.darkLogoHint")}</p>
                            </div>
                            <div className="flex min-h-24 items-center justify-center rounded-lg border border-dashed border-stone-700 bg-stone-950 p-4">
                                <img src={darkLogoUrl} alt="" aria-hidden className={cn("h-12 max-w-full object-contain", isDefaultLogo(darkLogoUrl) && "invert")} />
                            </div>
                            <Upload.Dragger className="!block h-40" accept="image/png,image/jpeg,image/webp" maxCount={1} showUploadList={false} beforeUpload={logoUploadHandler("dark")} disabled={uploadingLogo !== null}>
                                <p className="ant-upload-drag-icon">
                                    <UploadCloud className="mx-auto size-5 text-stone-500" />
                                </p>
                                <p className="ant-upload-text">{uploadingLogo === "dark" ? t("branding.uploading") : t("branding.uploadDark")}</p>
                                <p className="ant-upload-hint">{t("branding.uploadHint")}</p>
                            </Upload.Dragger>
                        </div>
                    </div>
                </section>
            </div>

            <section className="rounded-xl border border-stone-200 p-5 dark:border-stone-800">
                <div className="flex flex-wrap items-center justify-between gap-4">
                    <div>
                        <h2 className="text-base font-medium">{t("branding.loginBackgroundTitle")}</h2>
                        <p className="mt-1 text-sm text-stone-500">{t("branding.loginBackgroundDescription")}</p>
                    </div>
                    <div className="grid w-full grid-cols-2 gap-3 md:grid-cols-4">
                        {(Object.keys(backgroundNames) as LoginBackgroundMode[]).map((mode) => (
                            <button
                                key={mode}
                                type="button"
                                className={cn("relative overflow-hidden rounded-lg border text-left transition disabled:cursor-wait", loginBackground === mode ? "border-current ring-1 ring-current" : "border-stone-500/25 hover:border-stone-500")}
                                disabled={savingBackground}
                                aria-pressed={loginBackground === mode}
                                onClick={() => void saveLoginBackground(mode)}
                            >
                                {isSpaceScene(mode) ? (
                                    <img src={spaceImages[mode]} alt="" loading="lazy" className="aspect-video w-full object-cover" />
                                ) : (
                                    <span
                                        className={cn(
                                            "grid aspect-video w-full place-items-center",
                                            mode === "original" && "bg-[radial-gradient(#555_1px,transparent_1px)] [background-size:10px_10px]",
                                            mode === "nebula" && "bg-[radial-gradient(ellipse_at_35%_25%,#434190,transparent_45%),radial-gradient(#b3c3ff_0.7px,#071123_1px)] [background-size:100%_100%,17px_17px]",
                                            mode === "silk" && "bg-[linear-gradient(150deg,#08091c_10%,#2365f0_36%,#56dfff_40%,#3d33a8_45%,#180d5b_60%,#c28eff_70%,#0b0b26_86%)]",
                                            mode === "space-random" && "bg-slate-950 text-white",
                                        )}
                                    >
                                        {mode === "space-random" && <Shuffle className="size-6" />}
                                    </span>
                                )}
                                <span className="block px-2.5 py-2 text-xs font-medium">{backgroundNames[mode]}</span>
                                {loginBackground === mode && <Check className="absolute top-2 right-2 size-5 rounded-full bg-white p-0.5 text-black shadow" />}
                            </button>
                        ))}
                    </div>
                </div>
            </section>
        </div>
    );
}
