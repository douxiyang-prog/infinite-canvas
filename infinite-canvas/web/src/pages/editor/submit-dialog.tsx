import { useEffect, useState } from "react";
import { Alert, App, Button, Checkbox, InputNumber, Modal, Segmented, Spin } from "antd";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { fetchCgtwSubmitPlan, submitCgtwFile, type CgtwSubmitKind } from "@/services/api/cgtw";

import type { ReviewItem } from "./types";
import { formatBytes } from "./utils";

const extensionOf = (name: string) => {
    const match = /\.([a-z0-9]{2,4})$/i.exec(name);
    return match ? `.${match[1].toLowerCase()}` : "";
};

export function EditorSubmitDialog({ open, item, onClose }: { open: boolean; item: ReviewItem | null; onClose: () => void }) {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const [kind, setKind] = useState<CgtwSubmitKind>("review");
    const [file, setFile] = useState<File | null>(null);
    const [version, setVersion] = useState<number | null>(null);
    const [convert, setConvert] = useState(false);
    const [trim, setTrim] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const db = item?.db || "";
    const taskId = item?.taskId || "";
    const plan = useQuery({
        queryKey: ["editor", "submit-plan", db, taskId, kind],
        queryFn: () => fetchCgtwSubmitPlan(db, taskId, kind),
        enabled: open && !!db && !!taskId,
        gcTime: 0,
        staleTime: 0,
    });

    useEffect(() => {
        if (!open) return;
        setKind("review");
        setFile(null);
        setVersion(null);
        setTrim(false);
        setError("");
    }, [open, item?.id]);

    const suggestedVersion = plan.data?.nextVersion;
    useEffect(() => {
        if (open && suggestedVersion) setVersion(suggestedVersion);
    }, [open, suggestedVersion, kind]);

    const sourceExt = file ? extensionOf(file.name) : "";
    useEffect(() => {
        if (!file || !plan.data) return;
        setConvert(file.type.startsWith("video/") && !plan.data.allowedExt.includes(sourceExt));
    }, [file, plan.data, sourceExt]);

    const data = plan.data;
    const ext = convert ? ".mov" : sourceExt;
    const extProblem = data && sourceExt && !data.allowedExt.includes(ext) ? t("editor.submit.unsupported") : "";
    const used = data ? new Set([...(data.cgtwVersions || []), ...(data.entries || []).map((entry) => entry.version).filter((value): value is number => value !== null)]) : new Set<number>();
    const versionProblem = version && used.has(version) ? t("editor.submit.versionExists") : "";
    const canSubmit = !!data && !!file && !!sourceExt && !!version && !extProblem && !versionProblem && !submitting;

    const submit = async () => {
        if (!canSubmit || !file || !version) return;
        setSubmitting(true);
        setError("");
        try {
            await submitCgtwFile({ db, taskId, kind, version, ext: sourceExt, file, convert, trim: convert && trim });
            message.success(t("editor.submit.success"));
            onClose();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : t("editor.submit.failed"));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Modal open={open} onCancel={() => !submitting && onClose()} title={t("editor.submit.title")} footer={null} width={560} destroyOnHidden>
            {!db || !taskId ? (
                <Alert type="warning" showIcon title={t("editor.submit.noTask")} />
            ) : (
                <div className="space-y-3">
                    <div className="text-sm text-stone-700 dark:text-stone-200">
                        {item?.eps} / {item?.shot} · {item?.pipeline}
                    </div>
                    <Segmented
                        value={kind}
                        options={[
                            { value: "review", label: t("editor.submit.review") },
                            { value: "render", label: t("editor.submit.render") },
                        ]}
                        onChange={(value) => setKind(value as CgtwSubmitKind)}
                    />
                    {plan.isLoading ? (
                        <div className="flex justify-center p-6"><Spin /></div>
                    ) : plan.isError ? (
                        <Alert type="error" showIcon title={t("editor.submit.noPlan")} />
                    ) : data ? (
                        <>
                            <div className="text-xs text-stone-500">{t("editor.submit.target")}: {data.dir}</div>
                            <input
                                type="file"
                                accept="video/*,image/*"
                                className="block w-full text-xs text-stone-500 file:mr-2 file:rounded file:border-0 file:bg-stone-100 file:px-2 file:py-1 file:text-xs dark:file:bg-stone-800"
                                onChange={(event) => {
                                    setFile(event.target.files?.[0] || null);
                                    event.target.value = "";
                                }}
                            />
                            <div className="text-xs text-stone-500">{file ? `${file.name} · ${formatBytes(file.size)}` : t("editor.submit.noFile")}</div>
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm">{t("editor.submit.version")}</span>
                                <InputNumber min={1} max={9999} precision={0} value={version} status={versionProblem ? "error" : undefined} onChange={(value) => setVersion(value)} />
                                {data.cgtwVersions.length ? <span className="text-xs text-stone-500">{t("editor.submit.existing")}: {data.cgtwVersions.map((value) => `v${value}`).join(", ")}</span> : null}
                            </div>
                            {versionProblem ? <div className="text-xs text-red-500">{versionProblem}</div> : null}
                            {file?.type.startsWith("video/") ? (
                                <Checkbox checked={convert} onChange={(event) => setConvert(event.target.checked)}>{t("editor.submit.convert")}</Checkbox>
                            ) : null}
                            {convert && data.target.frames ? (
                                <Checkbox checked={trim} onChange={(event) => setTrim(event.target.checked)}>{t("editor.submit.trim", { frames: data.target.frames })}</Checkbox>
                            ) : null}
                            {extProblem ? <Alert type="error" showIcon title={extProblem} /> : null}
                            {error ? <Alert type="error" showIcon title={error} /> : null}
                            <div className="flex justify-end gap-2 pt-1">
                                <Button disabled={submitting} onClick={onClose}>{t("editor.submit.cancel")}</Button>
                                <Button type="primary" loading={submitting} disabled={!canSubmit} onClick={() => void submit()}>{t("editor.submit.submit")}</Button>
                            </div>
                        </>
                    ) : null}
                </div>
            )}
        </Modal>
    );
}
