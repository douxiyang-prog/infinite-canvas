import { useEffect, useState, type ReactNode } from "react";
import { Button, Result, Spin } from "antd";
import { Navigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { fetchSetupStatus, type SetupStatus } from "@/services/api/setup";

export function RequireSetup({ children }: { children: ReactNode }) {
    const { t } = useTranslation();
    const [status, setStatus] = useState<SetupStatus | null>(null);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);

    useEffect(() => {
        let active = true;
        setError("");
        fetchSetupStatus()
            .then((next) => {
                if (active) setStatus(next);
            })
            .catch((reason) => {
                if (active) setError(reason instanceof Error ? reason.message : t("setup.readFailed"));
            });
        return () => {
            active = false;
        };
    }, [revision]);

    if (error) {
        return (
            <Result
                status="error"
                title={t("setup.readFailedTitle")}
                subTitle={error}
                extra={<Button onClick={() => setRevision((value) => value + 1)}>{t("common.retry")}</Button>}
            />
        );
    }
    if (!status) {
        return (
            <div className="flex h-dvh items-center justify-center bg-background">
                <Spin size="large" />
            </div>
        );
    }
    if (status.setupRequired) return <Navigate to="/setup" replace />;
    return children;
}
