import { LogIn } from "lucide-react";
import { useEffect, useState } from "react";
import { App, Button, Form, Input } from "antd";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { BrandLogo } from "@/components/layout/brand-logo";
import { LoginNebulaBackground } from "./components/login-nebula-background";
import { LoginCalendarPanel, LoginClockPanel } from "./components/login-side-panels";
import { useBrandingStore } from "@/stores/use-branding-store";
import { useUserStore } from "@/stores/use-user-store";

type LoginValues = {
    username: string;
    password: string;
};

export default function LoginPage() {
    const { message } = App.useApp();
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const user = useUserStore((state) => state.user);
    const companyName = useBrandingStore((state) => state.companyName);
    const loginBackground = useBrandingStore((state) => state.loginBackground);
    const loginLogoOffsetX = useBrandingStore((state) => state.loginLogoOffsetX);
    const loginLogoOffsetY = useBrandingStore((state) => state.loginLogoOffsetY);
    const login = useUserStore((state) => state.login);
    const loadSession = useUserStore((state) => state.loadSession);
    const [submitting, setSubmitting] = useState(false);
    const from = typeof (location.state as { from?: unknown } | null)?.from === "string" ? (location.state as { from: string }).from : "/";

    useEffect(() => {
        void loadSession();
    }, [loadSession]);

    if (user) return <Navigate to={from} replace />;
    const nebulaBackground = loginBackground === "nebula";

    const submit = async (values: LoginValues) => {
        setSubmitting(true);
        try {
            await login(values.username, values.password);
            navigate(from, { replace: true });
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("login.failed"));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <main
            className={
                nebulaBackground
                    ? "relative isolate grid min-h-dvh grid-cols-1 items-center justify-items-center gap-8 overflow-hidden px-6 py-10 text-foreground xl:grid-cols-[280px_420px_240px] xl:justify-center xl:gap-14"
                    : "flex min-h-dvh items-center justify-center bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] px-6 py-10 text-foreground [background-size:16px_16px] dark:bg-[radial-gradient(rgba(245,245,244,.16)_1px,transparent_1px)]"
            }
        >
            {nebulaBackground ? <LoginNebulaBackground /> : null}
            {nebulaBackground ? (
                <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(255,255,255,.08),transparent_42%)] dark:bg-[radial-gradient(circle_at_50%_42%,rgba(96,165,250,.08),transparent_42%)]" />
            ) : null}
            {nebulaBackground ? <LoginClockPanel /> : null}
            <section
                className={
                    nebulaBackground
                        ? "relative z-10 w-full max-w-[420px] overflow-hidden rounded-2xl border border-white/80 bg-white/78 p-7 shadow-[0_28px_90px_-32px_rgba(51,65,85,.45)] backdrop-blur-2xl dark:border-white/[.12] dark:bg-black/72 dark:shadow-[0_28px_100px_-28px_rgba(0,0,0,.95)]"
                        : "relative w-full max-w-[420px] overflow-hidden rounded-2xl border border-stone-200 bg-background p-7 shadow-sm dark:border-stone-800"
                }
            >
                <div className="relative mb-7 flex items-baseline justify-start gap-3 sm:gap-4">
                    <div className="shrink-0" style={{ transform: `translate(${loginLogoOffsetX}px, ${loginLogoOffsetY}px)` }}>
                        <BrandLogo className="h-16 w-auto max-w-36" />
                    </div>
                    <h1 className="min-w-0 break-words text-4xl font-semibold leading-none tracking-tight sm:text-5xl">{companyName || t("meta.title")}</h1>
                </div>

                <Form<LoginValues> className="relative" layout="vertical" requiredMark={false} onFinish={(values) => void submit(values)}>
                    <Form.Item label={t("login.username")} name="username" rules={[{ required: true, message: t("login.usernameRequired") }]}>
                        <Input classNames={{ root: "!bg-white/50 dark:!bg-black/50", input: "bg-transparent" }} size="large" autoComplete="username" autoFocus />
                    </Form.Item>
                    <Form.Item label={t("login.password")} name="password" rules={[{ required: true, message: t("login.passwordRequired") }]}>
                        <Input.Password classNames={{ root: "!bg-white/50 dark:!bg-black/50", input: "bg-transparent" }} size="large" autoComplete="current-password" />
                    </Form.Item>
                    <Button className="mt-2 w-full" type="primary" size="large" htmlType="submit" loading={submitting} icon={<LogIn className="size-4" />}>
                        {t("login.submit")}
                    </Button>
                </Form>
                <div className="relative mt-5 text-center text-xs text-stone-500 dark:text-stone-400">
                    <Link className="transition hover:text-stone-950 dark:hover:text-stone-100" to="/license">
                        {t("license.entry")}
                    </Link>
                </div>
            </section>
            {nebulaBackground ? <LoginCalendarPanel /> : null}
        </main>
    );
}
