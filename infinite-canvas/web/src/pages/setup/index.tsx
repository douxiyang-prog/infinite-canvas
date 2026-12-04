import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, App, Button, Input, InputNumber, Spin, Steps, Tag } from "antd";
import { ArrowRight, Check, CheckCircle2, Database, FolderCheck, HardDrive, LockKeyhole, RefreshCw, Server, ShieldCheck, X } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { BrandLogo } from "@/components/layout/brand-logo";
import { fetchAdminStorageConfig, fetchSetupStatus, completeStorageSetup, validateStorageSetup, type AdminStorageConfig, type SetupStatus, type StorageValidation } from "@/services/api/setup";
import { useUserStore } from "@/stores/use-user-store";

function setupCopy(t: (key: string) => string) {
    return {
        title: t("setup.title"),
        subtitle: t("setup.subtitle"),
        steps: [t("setup.steps.environment"), t("setup.steps.storage"), t("setup.steps.defaults"), t("setup.steps.complete")],
        environmentTitle: t("setup.environmentTitle"),
        environmentDescription: t("setup.environmentDescription"),
        database: t("setup.database"),
        admin: t("setup.admin"),
        storage: t("setup.storage"),
        ready: t("setup.ready"),
        pending: t("setup.pending"),
        pathTitle: t("setup.pathTitle"),
        pathDescription: t("setup.pathDescription"),
        path: t("setup.path"),
        pathPlaceholder: t("setup.pathPlaceholder"),
        allowedRoots: t("setup.allowedRoots"),
        validate: t("setup.validate"),
        pathRequired: t("setup.pathRequired"),
        writable: t("setup.writable"),
        mounted: t("setup.mounted"),
        exists: t("setup.exists"),
        marker: t("setup.marker"),
        policyTitle: t("setup.policyTitle"),
        policyDescription: t("setup.policyDescription"),
        maxUpload: t("setup.maxUpload"),
        autosave: t("setup.autosave"),
        retention: t("setup.retention"),
        initialize: t("setup.initialize"),
        completeTitle: t("setup.completeTitle"),
        completeDescription: t("setup.completeDescription"),
        enter: t("setup.enter"),
        next: t("setup.next"),
        back: t("setup.back"),
        retry: t("setup.retry"),
        adminOnly: t("setup.adminOnly"),
        adminOnlyDescription: t("setup.adminOnlyDescription"),
        alreadyReady: t("setup.alreadyReady"),
        error: t("setup.error"),
        mb: t("setup.mb"),
        seconds: t("setup.seconds"),
        days: t("setup.days"),
    };
}

function StatusRow({ icon, label, ready, readyLabel, pendingLabel }: { icon: ReactNode; label: string; ready: boolean; readyLabel: string; pendingLabel: string }) {
    return (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-stone-200 px-4 py-4 dark:border-stone-800">
            <div className="flex min-w-0 items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-stone-100 dark:bg-stone-800">{icon}</span>
                <span className="truncate text-sm font-medium">{label}</span>
            </div>
            <Tag color={ready ? "success" : "warning"} bordered={false}>
                {ready ? readyLabel : pendingLabel}
            </Tag>
        </div>
    );
}

function CheckRow({ ok, label }: { ok: boolean; label: string }) {
    return (
        <div className="flex items-center gap-2 text-sm">
            {ok ? <Check className="size-4 text-emerald-500" /> : <X className="size-4 text-stone-400" />}
            <span className={ok ? "text-stone-700 dark:text-stone-200" : "text-stone-500"}>{label}</span>
        </div>
    );
}

export default function SetupPage() {
    const { t } = useTranslation();
    const text = setupCopy(t);
    const navigate = useNavigate();
    const { message } = App.useApp();
    const user = useUserStore((state) => state.user);
    const [status, setStatus] = useState<SetupStatus | null>(null);
    const [adminStorage, setAdminStorage] = useState<AdminStorageConfig | null>(null);
    const [step, setStep] = useState(0);
    const [path, setPath] = useState("");
    const [validation, setValidation] = useState<StorageValidation | null>(null);
    const [maxUploadMb, setMaxUploadMb] = useState(500);
    const [autosaveMs, setAutosaveMs] = useState(1500);
    const [trashRetentionDays, setTrashRetentionDays] = useState(14);
    const [loading, setLoading] = useState(true);
    const [validating, setValidating] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);
    const isAdmin = user?.role === "admin";

    useEffect(() => {
        let active = true;
        setLoading(true);
        setError("");
        Promise.all([fetchSetupStatus(), isAdmin ? fetchAdminStorageConfig() : Promise.resolve(null)])
            .then(([nextStatus, nextStorage]) => {
                if (!active) return;
                setStatus(nextStatus);
                setAdminStorage(nextStorage);
                if (nextStorage?.settings) {
                    setPath(nextStorage.settings.root);
                    setMaxUploadMb(nextStorage.settings.maxUploadMb);
                    setAutosaveMs(nextStorage.settings.autosaveMs);
                    setTrashRetentionDays(nextStorage.settings.trashRetentionDays);
                }
            })
            .catch((reason) => {
                if (active) setError(reason instanceof Error ? reason.message : text.error);
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
        };
    }, [isAdmin, revision, t]);

    const statusItems = useMemo(
        () => [
            { icon: <Database className="size-4" />, label: text.database, ready: Boolean(status?.databaseReady) },
            { icon: <ShieldCheck className="size-4" />, label: text.admin, ready: Boolean(status?.adminReady) },
            { icon: <HardDrive className="size-4" />, label: text.storage, ready: Boolean(status?.storageReady) },
        ],
        [status, t],
    );

    const validate = async () => {
        if (!path.trim()) {
            message.warning(text.pathRequired);
            return;
        }
        setValidating(true);
        setError("");
        try {
            const result = await validateStorageSetup(path.trim());
            setValidation(result);
            if (!result.valid) setError(result.message);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : text.error);
        } finally {
            setValidating(false);
        }
    };

    const initialize = async () => {
        setSaving(true);
        setError("");
        try {
            await completeStorageSetup({ path: path.trim(), maxUploadMb, autosaveMs, trashRetentionDays });
            setStep(3);
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : text.error);
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div className="flex h-dvh items-center justify-center bg-background">
                <Spin size="large" />
            </div>
        );
    }

    if (!isAdmin) {
        return (
            <div className="flex min-h-dvh items-center justify-center bg-background px-6">
                <div className="max-w-md text-center">
                    <LockKeyhole className="mx-auto size-10 text-stone-400" />
                    <h1 className="mt-5 text-xl font-semibold">{text.adminOnly}</h1>
                    <p className="mt-2 text-sm text-stone-500">{text.adminOnlyDescription}</p>
                </div>
            </div>
        );
    }

    if (status && !status.setupRequired && step < 3) {
        return (
            <div className="flex min-h-dvh items-center justify-center bg-background px-6">
                <div className="max-w-md text-center">
                    <CheckCircle2 className="mx-auto size-10 text-emerald-500" />
                    <h1 className="mt-5 text-xl font-semibold">{text.alreadyReady}</h1>
                    <Button type="primary" className="mt-6" onClick={() => navigate("/", { replace: true })}>
                        {text.enter}
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div className="relative min-h-dvh overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:16px_16px] dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]">
            <header className="flex h-14 items-center border-b border-stone-200 bg-background/90 px-6 backdrop-blur-xl dark:border-stone-800">
                <div className="flex items-center gap-2 text-sm font-semibold">
                    <BrandLogo className="h-5 w-auto max-w-24" />
                    <span>{text.title}</span>
                </div>
                <Button type="text" className="ml-auto" icon={<RefreshCw className="size-4" />} onClick={() => setRevision((value) => value + 1)}>
                    {text.retry}
                </Button>
            </header>

            <main className="mx-auto max-w-4xl px-6 py-10">
                <div className="mb-8">
                    <h1 className="text-3xl font-semibold tracking-tight">{text.title}</h1>
                    <p className="mt-2 text-sm text-stone-500">{text.subtitle}</p>
                </div>
                <Steps current={step} items={text.steps.map((title) => ({ title }))} className="mb-8" />

                <section className="rounded-2xl border border-stone-200 bg-background/95 p-6 shadow-sm dark:border-stone-800">
                    {error ? <Alert className="mb-5" type="error" showIcon message={text.error} description={error} /> : null}

                    {step === 0 ? (
                        <div>
                            <h2 className="text-lg font-semibold">{text.environmentTitle}</h2>
                            <p className="mt-1 text-sm text-stone-500">{text.environmentDescription}</p>
                            <div className="mt-6 grid gap-3 md:grid-cols-3">
                                {statusItems.map((item) => (
                                    <StatusRow key={item.label} icon={item.icon} label={item.label} ready={item.ready} readyLabel={text.ready} pendingLabel={text.pending} />
                                ))}
                            </div>
                            <div className="mt-8 flex justify-end">
                                <Button type="primary" disabled={!status?.databaseReady || !status.adminReady} onClick={() => setStep(1)} icon={<ArrowRight className="size-4" />} iconPlacement="end">
                                    {text.next}
                                </Button>
                            </div>
                        </div>
                    ) : null}

                    {step === 1 ? (
                        <div>
                            <h2 className="text-lg font-semibold">{text.pathTitle}</h2>
                            <p className="mt-1 text-sm text-stone-500">{text.pathDescription}</p>
                            <div className="mt-6">
                                <label className="mb-2 block text-sm font-medium">{text.path}</label>
                                <div className="flex flex-col gap-2 sm:flex-row">
                                    <Input prefix={<HardDrive className="size-4 text-stone-400" />} value={path} placeholder={text.pathPlaceholder} onChange={(event) => { setPath(event.target.value); setValidation(null); }} />
                                    <Button icon={<FolderCheck className="size-4" />} loading={validating} onClick={() => void validate()}>
                                        {text.validate}
                                    </Button>
                                </div>
                                {adminStorage?.allowedRoots.length ? (
                                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-stone-500">
                                        <span>{text.allowedRoots}:</span>
                                        {adminStorage.allowedRoots.map((root) => <Tag key={root}>{root}</Tag>)}
                                    </div>
                                ) : null}
                                {validation ? (
                                    <div className="mt-5 grid gap-3 rounded-xl border border-stone-200 p-4 dark:border-stone-800 sm:grid-cols-2 lg:grid-cols-4">
                                        <CheckRow ok={validation.mounted} label={text.mounted} />
                                        <CheckRow ok={validation.exists} label={text.exists} />
                                        <CheckRow ok={validation.writable} label={text.writable} />
                                        <CheckRow ok={validation.initialized || validation.empty} label={text.marker} />
                                    </div>
                                ) : null}
                            </div>
                            <div className="mt-8 flex justify-between">
                                <Button onClick={() => setStep(0)}>{text.back}</Button>
                                <Button type="primary" disabled={!validation?.valid} onClick={() => setStep(2)} icon={<ArrowRight className="size-4" />} iconPlacement="end">
                                    {text.next}
                                </Button>
                            </div>
                        </div>
                    ) : null}

                    {step === 2 ? (
                        <div>
                            <h2 className="text-lg font-semibold">{text.policyTitle}</h2>
                            <p className="mt-1 text-sm text-stone-500">{text.policyDescription}</p>
                            <div className="mt-6 grid gap-5 md:grid-cols-3">
                                <label className="text-sm">
                                    <span className="mb-2 block font-medium">{text.maxUpload}</span>
                                    <InputNumber min={1} max={500} value={maxUploadMb} addonAfter={text.mb} className="w-full" onChange={(value) => setMaxUploadMb(Number(value) || 500)} />
                                </label>
                                <label className="text-sm">
                                    <span className="mb-2 block font-medium">{text.autosave}</span>
                                    <InputNumber min={400} max={30_000} step={100} value={autosaveMs} addonAfter={text.seconds} className="w-full" onChange={(value) => setAutosaveMs(Number(value) || 1500)} />
                                </label>
                                <label className="text-sm">
                                    <span className="mb-2 block font-medium">{text.retention}</span>
                                    <InputNumber min={1} max={365} value={trashRetentionDays} addonAfter={text.days} className="w-full" onChange={(value) => setTrashRetentionDays(Number(value) || 14)} />
                                </label>
                            </div>
                            <div className="mt-8 flex justify-between">
                                <Button onClick={() => setStep(1)}>{text.back}</Button>
                                <Button type="primary" loading={saving} onClick={() => void initialize()} icon={<Server className="size-4" />}>
                                    {text.initialize}
                                </Button>
                            </div>
                        </div>
                    ) : null}

                    {step === 3 ? (
                        <div className="py-8 text-center">
                            <CheckCircle2 className="mx-auto size-14 text-emerald-500" />
                            <h2 className="mt-5 text-2xl font-semibold">{text.completeTitle}</h2>
                            <p className="mt-2 text-sm text-stone-500">{text.completeDescription}</p>
                            <Button type="primary" size="large" className="mt-7" onClick={() => navigate("/", { replace: true })}>
                                {text.enter}
                            </Button>
                        </div>
                    ) : null}
                </section>
            </main>
        </div>
    );
}
