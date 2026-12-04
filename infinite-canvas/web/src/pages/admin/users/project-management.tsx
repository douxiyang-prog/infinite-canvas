import { Folder, Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import { useState } from "react";
import { App, Button, Form, Input, Modal, Popconfirm, Select, Space, Table, Tag } from "antd";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { createAdminTeamProject, deleteAdminTeamProject, fetchAdminTeamProjects, replaceAdminTeamProjectMembers, updateAdminTeamProject } from "@/services/api/team-projects";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { useUserStore } from "@/stores/use-user-store";
import type { TeamProject } from "@/types/team-project";
import type { AuthUser } from "@/types/user";

type ProjectFormValues = {
    title: string;
    description?: string;
    userIds: number[];
};

export function AdminProjectManagement({ users }: { users: AuthUser[] }) {
    const { t } = useTranslation();
    const { message } = App.useApp();
    const queryClient = useQueryClient();
    const currentUser = useUserStore((state) => state.user);
    const [form] = Form.useForm<ProjectFormValues>();
    const [editorOpen, setEditorOpen] = useState(false);
    const [editingProject, setEditingProject] = useState<TeamProject | null>(null);
    const [submitting, setSubmitting] = useState(false);
    const { data: projects = [], isLoading } = useQuery({ queryKey: ["admin-team-projects"], queryFn: fetchAdminTeamProjects });
    const userOptions = users.map((user) => ({
        value: user.id,
        label: `${user.displayName} (@${user.username})${user.status === "active" ? "" : t("admin.projects.disabledSuffix")}`,
    }));

    const refresh = async () => {
        await queryClient.invalidateQueries({ queryKey: ["admin-team-projects"] });
        await useCanvasStore.getState().refreshProjects().catch(() => undefined);
    };
    const openCreate = () => {
        setEditingProject(null);
        form.setFieldsValue({ title: "", description: "", userIds: currentUser ? [currentUser.id] : [] });
        setEditorOpen(true);
    };
    const openEdit = (project: TeamProject) => {
        setEditingProject(project);
        form.setFieldsValue({
            title: project.title,
            description: project.description,
            userIds: project.members.map((member) => member.userId),
        });
        setEditorOpen(true);
    };
    const submit = async (values: ProjectFormValues) => {
        setSubmitting(true);
        try {
            if (editingProject) {
                await updateAdminTeamProject(editingProject.id, { title: values.title, description: values.description || "" });
                await replaceAdminTeamProjectMembers(editingProject.id, values.userIds);
                message.success(t("admin.projects.updated"));
            } else {
                await createAdminTeamProject({
                    title: values.title,
                    description: values.description,
                    userIds: values.userIds,
                });
                message.success(t("admin.projects.created"));
            }
            setEditorOpen(false);
            form.resetFields();
            await refresh();
        } catch (error) {
            message.error(error instanceof Error ? error.message : editingProject ? t("admin.projects.updateFailed") : t("admin.projects.createFailed"));
        } finally {
            setSubmitting(false);
        }
    };
    const remove = async (project: TeamProject) => {
        try {
            await deleteAdminTeamProject(project.id);
            message.success(t("admin.projects.deleted"));
            await refresh();
        } catch (error) {
            message.error(error instanceof Error ? error.message : t("admin.projects.deleteFailed"));
        }
    };

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h2 className="flex items-center gap-2 text-lg font-semibold text-stone-950 dark:text-stone-100">
                        <Folder className="size-5" />
                        {t("admin.projects.title")}
                    </h2>
                    <p className="mt-1 text-sm text-stone-500">{t("admin.projects.description")}</p>
                </div>
                <Button type="primary" icon={<Plus className="size-4" />} onClick={openCreate}>
                    {t("admin.projects.newProject")}
                </Button>
            </div>

            <div className="overflow-hidden rounded-xl border border-stone-200 bg-background dark:border-stone-800">
                <Table<TeamProject>
                    rowKey="id"
                    loading={isLoading}
                    dataSource={projects}
                    pagination={false}
                    scroll={{ x: 850 }}
                    locale={{ emptyText: t("admin.projects.emptyText") }}
                    columns={[
                        {
                            title: t("admin.projects.colProject"),
                            key: "project",
                            width: 260,
                            render: (_, project) => (
                                <div className="min-w-0">
                                    <div className="truncate font-medium">{project.title}</div>
                                    <div className="mt-1 truncate text-xs text-stone-500">{project.description || t("admin.projects.noDescription")}</div>
                                </div>
                            ),
                        },
                        {
                            title: t("admin.projects.colMembers"),
                            key: "members",
                            render: (_, project) => (
                                <Space size={[4, 4]} wrap>
                                    {project.members.length ? project.members.map((member) => <Tag key={member.userId}>{member.displayName}</Tag>) : <span className="text-sm text-stone-400">{t("admin.projects.noMembers")}</span>}
                                </Space>
                            ),
                        },
                        {
                            title: t("admin.projects.colCanvasCount"),
                            dataIndex: "canvasCount",
                            width: 110,
                            render: (count: number) => <span>{t("admin.projects.canvasCount", { count })}</span>,
                        },
                        {
                            title: t("admin.projects.colUpdatedAt"),
                            dataIndex: "updatedAt",
                            width: 180,
                            render: (value: string) => new Date(value).toLocaleString(),
                        },
                        {
                            title: t("admin.users.colActions"),
                            key: "actions",
                            width: 160,
                            render: (_, project) => (
                                <Space size={4}>
                                    <Button type="link" size="small" icon={<Pencil className="size-3.5" />} onClick={() => openEdit(project)}>
                                        {t("common.edit")}
                                    </Button>
                                    <Popconfirm title={t("admin.projects.deleteTitle", { name: project.title })} description={t("admin.projects.deleteDescription")} okText={t("common.delete")} cancelText={t("common.cancel")} okButtonProps={{ danger: true }} onConfirm={() => void remove(project)}>
                                        <Button type="link" size="small" danger icon={<Trash2 className="size-3.5" />}>
                                            {t("common.delete")}
                                        </Button>
                                    </Popconfirm>
                                </Space>
                            ),
                        },
                    ]}
                />
            </div>

            <Modal
                open={editorOpen}
                title={editingProject ? t("admin.projects.editTitle") : t("admin.projects.newProject")}
                okText={editingProject ? t("common.save") : t("admin.projects.create")}
                cancelText={t("common.cancel")}
                confirmLoading={submitting}
                onOk={() => form.submit()}
                onCancel={() => {
                    setEditorOpen(false);
                    form.resetFields();
                }}
            >
                <Form<ProjectFormValues> form={form} layout="vertical" requiredMark={false} onFinish={(values) => void submit(values)}>
                    <Form.Item label={t("admin.projects.projectName")} name="title" rules={[{ required: true, message: t("admin.projects.projectNameRequired") }]}>
                        <Input maxLength={200} placeholder={t("admin.projects.projectNamePlaceholder")} />
                    </Form.Item>
                    <Form.Item label={t("admin.projects.projectDescription")} name="description">
                        <Input.TextArea maxLength={500} rows={3} placeholder={t("admin.projects.projectDescriptionPlaceholder")} />
                    </Form.Item>
                    <Form.Item label={t("admin.projects.projectMembers")} name="userIds">
                        <Select mode="multiple" allowClear showSearch optionFilterProp="label" options={userOptions} placeholder={t("admin.projects.projectMembersPlaceholder")} suffixIcon={<UsersRound className="size-4" />} />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
}
