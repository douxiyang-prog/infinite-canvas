import { KeyRound, Plus, RadioTower, Shield, UserRound } from "lucide-react";
import { useState } from "react";
import { App, Button, Form, Input, Modal, Popconfirm, Select, Space, Switch, Table, Tabs, Tag } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";

import { createManagedUser, fetchUsers, updateManagedUser } from "@/services/api/users";
import { useUserStore } from "@/stores/use-user-store";
import type { AuthUser, UserRole } from "@/types/user";
import { AdminProjectManagement } from "@/pages/admin/users/project-management";

type CreateValues = {
    username: string;
    displayName: string;
    password: string;
    role: UserRole;
};

type PasswordValues = {
    password: string;
};

export default function AdminUsersPage() {
    const currentUser = useUserStore((state) => state.user);
    if (!currentUser || currentUser.role !== "admin") return <Navigate to="/" replace />;
    return (
        <main className="h-full overflow-y-auto bg-background">
            <AdminUsersPanel />
        </main>
    );
}

export function AdminUsersPanel() {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const navigate = useNavigate();
    const queryClient = useQueryClient();
    const currentUser = useUserStore((state) => state.user);
    const clearSession = useUserStore((state) => state.clearSession);
    const [createForm] = Form.useForm<CreateValues>();
    const [passwordForm] = Form.useForm<PasswordValues>();
    const [createOpen, setCreateOpen] = useState(false);
    const [activeTab, setActiveTab] = useState("users");
    const [createSubmitting, setCreateSubmitting] = useState(false);
    const [passwordSubmitting, setPasswordSubmitting] = useState(false);
    const [passwordUser, setPasswordUser] = useState<AuthUser | null>(null);
    const { data: users = [], isLoading } = useQuery({ queryKey: ["admin-users"], queryFn: fetchUsers });

    const refresh = () => queryClient.invalidateQueries({ queryKey: ["admin-users"] });

    const create = async (values: CreateValues) => {
        setCreateSubmitting(true);
        try {
            await createManagedUser(values);
            message.success(t("admin.users.created"));
            setCreateOpen(false);
            createForm.resetFields();
            await refresh();
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("admin.users.createFailed"));
        } finally {
            setCreateSubmitting(false);
        }
    };

    const toggleStatus = async (user: AuthUser) => {
        try {
            await updateManagedUser(user.id, { status: user.status === "active" ? "disabled" : "active" });
            message.success(user.status === "active" ? t("admin.users.disabled") : t("admin.users.enabled"));
            await refresh();
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("admin.users.updateFailed"));
        }
    };

    const changeRole = async (user: AuthUser, role: UserRole) => {
        try {
            await updateManagedUser(user.id, { role });
            message.success(t("admin.users.roleUpdated"));
            await refresh();
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("admin.users.roleUpdateFailed"));
        }
    };

    const changeModule = async (user: AuthUser, key: "canUseCgtw" | "canUseEditor", checked: boolean) => {
        try {
            await updateManagedUser(user.id, key === "canUseCgtw" ? { canUseCgtw: checked } : { canUseEditor: checked });
            message.success(t("admin.users.moduleUpdated"));
            await refresh();
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("admin.users.moduleUpdateFailed"));
        }
    };

    const resetPassword = async (values: PasswordValues) => {
        if (!passwordUser) return;
        setPasswordSubmitting(true);
        try {
            await updateManagedUser(passwordUser.id, { password: values.password });
            message.success(t("admin.users.passwordReset"));
            if (passwordUser.id === currentUser?.id) {
                clearSession();
                navigate("/login", { replace: true });
                return;
            }
            setPasswordUser(null);
            passwordForm.resetFields();
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("admin.users.passwordResetFailed"));
        } finally {
            setPasswordSubmitting(false);
        }
    };

    return (
        <div className="bg-background">
            <div className="mx-auto max-w-6xl px-6 py-7">
                <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
                    <div>
                        <h1 className="flex items-center gap-2 text-xl font-semibold text-stone-950 dark:text-stone-100">
                            <Shield className="size-5" />
                            {t("admin.users.title")}
                        </h1>
                        <p className="mt-1 text-sm text-stone-500">{t("admin.users.description")}</p>
                    </div>
                    {activeTab === "users" ? (
                        <Button type="primary" icon={<Plus className="size-4" />} onClick={() => setCreateOpen(true)}>
                            {t("admin.users.addUser")}
                        </Button>
                    ) : null}
                </div>

                <Tabs
                    activeKey={activeTab}
                    onChange={setActiveTab}
                    items={[
                        {
                            key: "users",
                            label: t("admin.users.tabUsers"),
                            children: (
                                <div className="overflow-hidden rounded-xl border border-stone-200 bg-background dark:border-stone-800">
                                    <Table<AuthUser>
                                        rowKey="id"
                                        loading={isLoading}
                                        dataSource={users}
                                        pagination={false}
                                        scroll={{ x: 1180 }}
                                        columns={[
                                            {
                                                title: t("admin.users.colUser"),
                                                key: "user",
                                                width: 210,
                                                render: (_, user) => (
                                                    <div className="flex items-center gap-3">
                                                        <span className="grid size-8 place-items-center rounded-full bg-stone-100 text-xs font-semibold text-stone-700 dark:bg-stone-800 dark:text-stone-200">
                                                            {user.displayName.slice(0, 1).toUpperCase()}
                                                        </span>
                                                        <div className="min-w-0">
                                                            <div className="truncate font-medium">{user.displayName}</div>
                                                            <div className="truncate text-xs text-stone-500">@{user.username}</div>
                                                        </div>
                                                    </div>
                                                ),
                                            },
                                            {
                                                title: t("admin.users.colRole"),
                                                dataIndex: "role",
                                                width: 130,
                                                render: (role: UserRole, user) => (
                                                    <Select<UserRole>
                                                        size="small"
                                                        value={role}
                                                        disabled={user.id === currentUser?.id}
                                                        className="w-24"
                                                        options={[
                                                            { value: "user", label: t("topNav.roleUser") },
                                                            { value: "admin", label: t("topNav.roleAdmin") },
                                                        ]}
                                                        onChange={(value) => void changeRole(user, value)}
                                                    />
                                                ),
                                            },
                                            {
                                                title: t("admin.users.colCgtw"),
                                                dataIndex: "canUseCgtw",
                                                width: 110,
                                                render: (value: boolean, user) => (
                                                    <Switch size="small" checked={user.role === "admin" || value} disabled={user.role === "admin"} onChange={(checked) => void changeModule(user, "canUseCgtw", checked)} />
                                                ),
                                            },
                                            {
                                                title: t("admin.users.colEditor"),
                                                dataIndex: "canUseEditor",
                                                width: 110,
                                                render: (value: boolean, user) => (
                                                    <Switch size="small" checked={user.role === "admin" || value} disabled={user.role === "admin"} onChange={(checked) => void changeModule(user, "canUseEditor", checked)} />
                                                ),
                                            },
                                            {
                                                title: t("admin.users.colStatus"),
                                                dataIndex: "status",
                                                width: 100,
                                                render: (status: AuthUser["status"]) => <Tag color={status === "active" ? "green" : "default"}>{status === "active" ? t("admin.users.statusActive") : t("admin.users.statusDisabled")}</Tag>,
                                            },
                                            {
                                                title: t("admin.users.colLastLogin"),
                                                dataIndex: "lastLoginAt",
                                                width: 180,
                                                render: (value: string | null) => (value ? new Date(value).toLocaleString() : t("admin.users.neverLoggedIn")),
                                            },
                                            {
                                                title: t("admin.users.colCreatedAt"),
                                                dataIndex: "createdAt",
                                                width: 180,
                                                render: (value: string) => new Date(value).toLocaleString(),
                                            },
                                            {
                                                title: t("admin.users.colActions"),
                                                key: "actions",
                                                width: 280,
                                                render: (_, user) => (
                                                    <Space size={4}>
                                                        <Button type="link" size="small" icon={<RadioTower className="size-3.5" />} onClick={() => navigate(`/admin/settings?tab=user-channels&user=${user.id}`)}>
                                                            {t("admin.users.channelAccess")}
                                                        </Button>
                                                        <Button type="link" size="small" icon={<KeyRound className="size-3.5" />} onClick={() => setPasswordUser(user)}>
                                                            {t("admin.users.resetPassword")}
                                                        </Button>
                                                        <Popconfirm
                                                            title={user.status === "active" ? t("admin.users.disableTitle") : t("admin.users.enableTitle")}
                                                            description={user.status === "active" ? t("admin.users.disableDescription") : undefined}
                                                            onConfirm={() => void toggleStatus(user)}
                                                            disabled={user.id === currentUser?.id}
                                                        >
                                                            <Button type="link" size="small" danger={user.status === "active"} disabled={user.id === currentUser?.id}>
                                                                {user.status === "active" ? t("admin.users.disable") : t("admin.users.enable")}
                                                            </Button>
                                                        </Popconfirm>
                                                    </Space>
                                                ),
                                            },
                                        ]}
                                    />
                                </div>
                            ),
                        },
                        {
                            key: "projects",
                            label: t("admin.users.tabProjects"),
                            children: <AdminProjectManagement users={users} />,
                        },
                    ]}
                />
            </div>

            <Modal
                open={createOpen}
                title={t("admin.users.createTitle")}
                okText={t("admin.users.createOk")}
                cancelText={t("common.cancel")}
                confirmLoading={createSubmitting}
                onOk={() => createForm.submit()}
                onCancel={() => {
                    setCreateOpen(false);
                    createForm.resetFields();
                }}
            >
                <Form<CreateValues> form={createForm} layout="vertical" initialValues={{ role: "user" }} requiredMark={false} onFinish={(values) => void create(values)}>
                    <Form.Item label={t("admin.users.username")} name="username" rules={[{ required: true, message: t("admin.users.usernameRequired") }]}>
                        <Input prefix={<UserRound className="size-4 text-stone-400" />} autoComplete="off" />
                    </Form.Item>
                    <Form.Item label={t("admin.users.displayName")} name="displayName" rules={[{ required: true, message: t("admin.users.displayNameRequired") }]}>
                        <Input />
                    </Form.Item>
                    <Form.Item
                        label={t("admin.users.initialPassword")}
                        name="password"
                        rules={[
                            { required: true, message: t("admin.users.initialPasswordRequired") },
                            { min: 10, message: t("admin.users.passwordMin") },
                        ]}
                    >
                        <Input.Password autoComplete="new-password" />
                    </Form.Item>
                    <Form.Item label={t("admin.users.roleLabel")} name="role" rules={[{ required: true }]}>
                        <Select
                            options={[
                                { value: "user", label: t("admin.users.roleUserOption") },
                                { value: "admin", label: t("topNav.roleAdmin") },
                            ]}
                        />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                open={Boolean(passwordUser)}
                title={passwordUser ? t("admin.users.resetTitleFor", { name: passwordUser.displayName }) : t("admin.users.resetPassword")}
                okText={t("admin.users.resetOk")}
                cancelText={t("common.cancel")}
                confirmLoading={passwordSubmitting}
                onOk={() => passwordForm.submit()}
                onCancel={() => {
                    setPasswordUser(null);
                    passwordForm.resetFields();
                }}
            >
                <Form<PasswordValues> form={passwordForm} layout="vertical" requiredMark={false} onFinish={(values) => void resetPassword(values)}>
                    <Form.Item
                        label={t("admin.users.newPassword")}
                        name="password"
                        rules={[
                            { required: true, message: t("admin.users.newPasswordRequired") },
                            { min: 10, message: t("admin.users.passwordMin") },
                        ]}
                    >
                        <Input.Password autoComplete="new-password" />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
}
