import { CheckSquare, RadioTower, Save, Square, Users } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { App, Button, Checkbox, Empty, Input, Spin, Switch, Tag } from "antd";
import { useQuery } from "@tanstack/react-query";
import { Navigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { fetchUsers } from "@/services/api/users";
import { fetchUserChannelConfig, saveUserChannelConfig } from "@/services/api/user-channels";
import { useUserStore } from "@/stores/use-user-store";
import { cn } from "@/lib/utils";
import type { AuthUser } from "@/types/user";

export default function AdminUserChannelsPage() {
    const currentUser = useUserStore((state) => state.user);
    if (!currentUser || currentUser.role !== "admin") return <Navigate to="/" replace />;
    return (
        <main className="h-full overflow-y-auto bg-background">
            <AdminUserChannelsPanel />
        </main>
    );
}

export function AdminUserChannelsPanel() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const [searchParams] = useSearchParams();
    const [keyword, setKeyword] = useState("");
    const [selectedUserId, setSelectedUserId] = useState<number | null>(() => Number(searchParams.get("user")) || null);
    const [allChannels, setAllChannels] = useState(true);
    const [channelIds, setChannelIds] = useState<string[]>([]);
    const [version, setVersion] = useState(0);
    const [saving, setSaving] = useState(false);
    const usersQuery = useQuery({ queryKey: ["admin-users"], queryFn: fetchUsers });
    const users = usersQuery.data || [];
    const selectedUser = users.find((user) => user.id === selectedUserId) || null;
    const configQuery = useQuery({
        queryKey: ["admin-user-channels", selectedUserId],
        queryFn: () => fetchUserChannelConfig(selectedUserId!),
        enabled: Boolean(selectedUserId),
    });

    useEffect(() => {
        if (selectedUserId || !users.length) return;
        setSelectedUserId((users.find((user) => user.role === "user") || users[0]).id);
    }, [selectedUserId, users]);

    useEffect(() => {
        if (!configQuery.data) return;
        setAllChannels(configQuery.data.assignment.allChannels);
        setChannelIds(configQuery.data.assignment.channelIds);
        setVersion(configQuery.data.assignment.version);
    }, [configQuery.data]);

    const filteredUsers = useMemo(() => {
        const query = keyword.trim().toLowerCase();
        if (!query) return users;
        return users.filter((user) => [user.username, user.displayName].join(" ").toLowerCase().includes(query));
    }, [keyword, users]);
    const channels = configQuery.data?.channels || [];
    const selectedChannels = new Set(channelIds);
    const targetIsAdmin = selectedUser?.role === "admin";
    const usesAllChannels = allChannels || targetIsAdmin;

    const save = async () => {
        if (!selectedUser) return;
        setSaving(true);
        try {
            const result = await saveUserChannelConfig(selectedUser.id, {
                allChannels,
                channelIds: allChannels ? [] : channelIds,
                expectedVersion: version,
            });
            setVersion(result.assignment.version);
            setChannelIds(result.assignment.channelIds);
            await configQuery.refetch();
            message.success(t("admin.userChannels.updated", { name: selectedUser.displayName }));
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("admin.userChannels.saveFailed"));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="bg-background">
            <div className="mx-auto max-w-6xl px-6 py-7">
                <div className="mb-6">
                    <h1 className="flex items-center gap-2 text-xl font-semibold text-stone-950 dark:text-stone-100">
                        <RadioTower className="size-5" />
                        {t("admin.userChannels.title")}
                    </h1>
                    <p className="mt-1 text-sm text-stone-500">{t("admin.userChannels.description")}</p>
                </div>

                <section className="grid min-h-[560px] overflow-hidden rounded-xl border border-stone-200 md:grid-cols-[280px_minmax(0,1fr)] dark:border-stone-800">
                    <aside className="border-b border-stone-200 bg-stone-50 p-3 md:border-b-0 md:border-r dark:border-stone-800 dark:bg-stone-900/40">
                        <Input allowClear placeholder={t("admin.userChannels.searchUsers")} value={keyword} onChange={(event) => setKeyword(event.target.value)} />
                        <div className="mt-3 space-y-1">
                            {usersQuery.isLoading ? (
                                <div className="flex justify-center py-10">
                                    <Spin size="small" />
                                </div>
                            ) : null}
                            {filteredUsers.map((user) => (
                                <UserButton key={user.id} user={user} active={user.id === selectedUserId} onClick={() => setSelectedUserId(user.id)} />
                            ))}
                            {!usersQuery.isLoading && !filteredUsers.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("admin.userChannels.noMatchUsers")} className="py-8" /> : null}
                        </div>
                    </aside>

                    <div className="min-w-0 p-5">
                        {selectedUser ? (
                            <>
                                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-5 dark:border-stone-800">
                                    <div>
                                        <h2 className="text-base font-semibold">{selectedUser.displayName}</h2>
                                        <p className="mt-1 text-xs text-stone-500">
                                            @{selectedUser.username} · {selectedUser.role === "admin" ? t("topNav.roleAdmin") : t("admin.users.roleUserOption")}
                                        </p>
                                    </div>
                                    <Button type="primary" icon={<Save className="size-4" />} loading={saving} disabled={configQuery.isLoading || targetIsAdmin} onClick={() => void save()}>
                                        {t("admin.userChannels.saveConfig")}
                                    </Button>
                                </div>

                                {configQuery.isLoading ? (
                                    <div className="flex min-h-80 items-center justify-center">
                                        <Spin />
                                    </div>
                                ) : configQuery.isError ? (
                                    <div className="py-16 text-center text-sm text-red-500">{configQuery.error instanceof Error ? configQuery.error.message : t("admin.userChannels.readFailed")}</div>
                                ) : (
                                    <div className="pt-5">
                                        {targetIsAdmin ? (
                                            <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-700 dark:border-blue-900 dark:bg-blue-950/30 dark:text-blue-300">{t("admin.userChannels.adminAllChannels")}</div>
                                        ) : null}
                                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-stone-200 p-4 dark:border-stone-800">
                                            <div>
                                                <div className="text-sm font-medium">{t("admin.userChannels.allowAll")}</div>
                                                <div className="mt-1 text-xs text-stone-500">{t("admin.userChannels.allowAllHint")}</div>
                                            </div>
                                            <Switch checked={usesAllChannels} disabled={targetIsAdmin} checkedChildren={t("admin.userChannels.selectAll")} unCheckedChildren={t("admin.userChannels.custom")} onChange={setAllChannels} />
                                        </div>

                                        <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
                                            <div>
                                                <div className="text-sm font-medium">{t("admin.userChannels.availableChannels")}</div>
                                                <div className="mt-1 text-xs text-stone-500">
                                                    {t("admin.userChannels.selectedCount", { selected: usesAllChannels ? channels.length : channelIds.length, total: channels.length })}
                                                </div>
                                            </div>
                                            <div className="flex gap-2">
                                                <Button size="small" icon={<CheckSquare className="size-3.5" />} disabled={usesAllChannels || !channels.length} onClick={() => setChannelIds(channels.map((channel) => channel.id))}>
                                                    {t("admin.userChannels.selectAll")}
                                                </Button>
                                                <Button size="small" icon={<Square className="size-3.5" />} disabled={usesAllChannels || !channelIds.length} onClick={() => setChannelIds([])}>
                                                    {t("admin.userChannels.clear")}
                                                </Button>
                                            </div>
                                        </div>

                                        <div className={cn("mt-3 grid gap-3", usesAllChannels && "opacity-55")}>
                                            {channels.length ? (
                                                channels.map((channel) => (
                                                    <label key={channel.id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-stone-200 p-4 transition hover:bg-stone-50 dark:border-stone-800 dark:hover:bg-stone-900/50">
                                                        <Checkbox
                                                            checked={usesAllChannels || selectedChannels.has(channel.id)}
                                                            disabled={usesAllChannels}
                                                            onChange={(event) => setChannelIds((current) => (event.target.checked ? [...new Set([...current, channel.id])] : current.filter((id) => id !== channel.id)))}
                                                        />
                                                        <span className="min-w-0 flex-1">
                                                            <span className="block text-sm font-medium">{channel.name}</span>
                                                            <span className="mt-2 flex flex-wrap gap-1">
                                                                {Array.from(new Set(channel.models.map((model) => model.capability))).map((capability) => (
                                                                    <Tag key={capability} className="m-0">
                                                                        {capability}
                                                                    </Tag>
                                                                ))}
                                                                <Tag className="m-0">{t("admin.userChannels.modelCount", { count: channel.models.length })}</Tag>
                                                            </span>
                                                        </span>
                                                    </label>
                                                ))
                                            ) : (
                                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("admin.userChannels.noChannels")} className="py-12" />
                                            )}
                                        </div>
                                    </div>
                                )}
                            </>
                        ) : (
                            <div className="flex min-h-80 items-center justify-center">
                                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t("admin.userChannels.selectUser")} />
                            </div>
                        )}
                    </div>
                </section>
            </div>
        </div>
    );
}

function UserButton({ user, active, onClick }: { user: AuthUser; active: boolean; onClick: () => void }) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition", active ? "bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900" : "hover:bg-stone-200/70 dark:hover:bg-stone-800")}
        >
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white/15 text-xs font-semibold">{user.displayName.slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{user.displayName}</span>
                <span className="block truncate text-xs opacity-60">@{user.username}</span>
            </span>
            <Users className="size-3.5 shrink-0 opacity-40" />
        </button>
    );
}
