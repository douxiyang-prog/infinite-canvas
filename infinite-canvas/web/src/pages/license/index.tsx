import { ArrowLeft, CheckCircle2, Scale, ShieldAlert } from "lucide-react";
import { Button } from "antd";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import { BrandLogo } from "@/components/layout/brand-logo";
import { APP_VERSION } from "@/constant/env";
import { useBrandingStore } from "@/stores/use-branding-store";

export default function LicensePage() {
    const { t } = useTranslation();
    const companyName = useBrandingStore((state) => state.companyName);
    const sections = [
        { icon: CheckCircle2, title: t("license.mit.title"), body: t("license.mit.body") },
        { icon: Scale, title: t("license.fork.title"), body: t("license.fork.body") },
        { icon: ShieldAlert, title: t("license.responsibility.title"), body: t("license.responsibility.body") },
    ];

    return (
        <main className="min-h-dvh bg-background px-5 py-8 text-foreground sm:px-8">
            <div className="mx-auto max-w-4xl">
                <div className="mb-8 flex items-center justify-between gap-4">
                    <Link to="/" className="flex items-center gap-2 text-sm font-medium text-stone-950 dark:text-stone-100">
                        <BrandLogo className="h-7 w-auto max-w-28" />
                        <span className="truncate">{companyName || t("meta.title")}</span>
                    </Link>
                    <Button icon={<ArrowLeft className="size-4" />} onClick={() => window.history.back()}>
                        {t("license.back")}
                    </Button>
                </div>

                <header className="mb-8 rounded-2xl border border-stone-200 bg-stone-50 p-7 dark:border-stone-800 dark:bg-stone-950">
                    <div className="mb-3 flex items-center gap-2 text-sm text-stone-500 dark:text-stone-400">
                        <Scale className="size-4" />
                        <span>{APP_VERSION}</span>
                    </div>
                    <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t("license.title")}</h1>
                    <p className="mt-3 max-w-3xl text-sm leading-7 text-stone-600 dark:text-stone-300">{t("license.subtitle")}</p>
                </header>

                <div className="space-y-5">
                    {sections.map(({ icon: Icon, title, body }) => (
                        <section key={title} className="rounded-2xl border border-stone-200 p-6 dark:border-stone-800">
                            <div className="mb-3 flex items-center gap-2">
                                <Icon className="size-5 text-amber-600 dark:text-amber-400" />
                                <h2 className="text-lg font-semibold">{title}</h2>
                            </div>
                            <p className="whitespace-pre-line text-sm leading-7 text-stone-600 dark:text-stone-300">{body}</p>
                        </section>
                    ))}

                    <section className="rounded-2xl border border-stone-200 p-6 dark:border-stone-800">
                        <h2 className="mb-3 text-lg font-semibold">{t("license.notice.title")}</h2>
                        <blockquote className="border-l-2 border-amber-500 pl-4 text-sm leading-7 text-stone-600 dark:text-stone-300">
                            {t("license.notice.body")}
                        </blockquote>
                    </section>

                    <section className="rounded-2xl border border-stone-200 p-6 dark:border-stone-800">
                        <h2 className="mb-3 text-lg font-semibold">{t("license.disclaimer.title")}</h2>
                        <p className="whitespace-pre-line text-sm leading-7 text-stone-600 dark:text-stone-300">{t("license.disclaimer.body")}</p>
                    </section>
                </div>
            </div>
        </main>
    );
}

