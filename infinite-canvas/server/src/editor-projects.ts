import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ResultSetHeader, RowDataPacket } from "mysql2";

import { db } from "./db";
import { HttpError } from "./http";
import { requireStorageSettings, resolveStoragePath } from "./storage";

const PROJECT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PROJECT_FILE = "project.json";
const PROJECT_FORMAT_VERSION = 1;
const locks = new Map<string, Promise<unknown>>();

type EditorProjectRow = RowDataPacket & {
  id: string;
  owner_user_id: number;
  title: string;
  storage_path: string;
  version: number;
  deleted_at: Date | string | null;
  updated_at: Date | string;
};

type EditorProjectFile = {
  app: "infinite-canvas-editor";
  formatVersion: number;
  version: number;
  savedAt: string;
  project: Record<string, unknown>;
};

function validId(value: string) {
  if (!PROJECT_ID.test(value)) throw new HttpError(400, "时间线工程 ID 格式不正确");
  return value;
}

function validProject(value: unknown, id: string) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "时间线工程数据格式不正确");
  const project = value as Record<string, unknown>;
  if (project.id !== id) throw new HttpError(400, "时间线工程 ID 不匹配");
  if (typeof project.title !== "string" || !project.title.trim())
    throw new HttpError(400, "时间线工程标题不能为空");
  for (const key of ["mediaGroups", "tracks", "clips", "notes"]) {
    if (!Array.isArray(project[key]))
      throw new HttpError(400, `时间线工程字段 ${key} 格式不正确`);
  }
  return project;
}

function relativePath(userId: number, projectId: string) {
  return `users/${userId}/editor-projects/${projectId}`;
}

async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(key) || Promise.resolve();
  const current = previous.catch(() => undefined).then(task);
  locks.set(key, current);
  try {
    return await current;
  } finally {
    if (locks.get(key) === current) locks.delete(key);
  }
}

async function readProjectFile(row: EditorProjectRow, root: string) {
  const filePath = resolveStoragePath(root, `${row.storage_path}/${PROJECT_FILE}`);
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch {
    throw new HttpError(500, `时间线工程 ${row.id} 的文件缺失`);
  }
  let stored: EditorProjectFile;
  try {
    stored = JSON.parse(content) as EditorProjectFile;
  } catch {
    throw new HttpError(500, `时间线工程 ${row.id} 的文件损坏`);
  }
  if (
    stored.app !== "infinite-canvas-editor" ||
    stored.formatVersion !== PROJECT_FORMAT_VERSION ||
    !stored.project ||
    stored.project.id !== row.id
  )
    throw new HttpError(500, `时间线工程 ${row.id} 的文件格式无效`);
  return {
    project: stored.project,
    version: Number(stored.version) || Number(row.version),
  };
}

async function ownedRow(userId: number, projectId: string) {
  validId(projectId);
  const [rows] = await db.execute<EditorProjectRow[]>(
    `SELECT id, owner_user_id, title, storage_path, version, deleted_at, updated_at
       FROM editor_projects
      WHERE id = ? AND owner_user_id = ?
      LIMIT 1`,
    [projectId, userId],
  );
  return rows[0] || null;
}

export async function listEditorProjects(userId: number) {
  const settings = await requireStorageSettings();
  const [rows] = await db.execute<EditorProjectRow[]>(
    `SELECT id, owner_user_id, title, storage_path, version, deleted_at, updated_at
       FROM editor_projects
      WHERE owner_user_id = ? AND deleted_at IS NULL
      ORDER BY updated_at DESC`,
    [userId],
  );
  const projects: Record<string, unknown>[] = [];
  const versions: Record<string, number> = {};
  for (const row of rows) {
    const loaded = await readProjectFile(row, settings.root);
    projects.push({ ...loaded.project, updatedAt: row.updated_at });
    versions[row.id] = loaded.version;
  }
  return { projects, versions };
}

export async function loadEditorProject(userId: number, projectId: string) {
  const settings = await requireStorageSettings();
  const row = await ownedRow(userId, projectId);
  if (!row || row.deleted_at) throw new HttpError(404, "时间线工程不存在");
  const loaded = await readProjectFile(row, settings.root);
  return { project: { ...loaded.project, updatedAt: row.updated_at }, version: loaded.version };
}

export async function saveEditorProject(
  userId: number,
  projectId: string,
  value: unknown,
  expectedVersion: number,
) {
  const project = validProject(value, projectId);
  const settings = await requireStorageSettings();
  return withLock(projectId, async () => {
    const current = await ownedRow(userId, projectId);
    if (current?.deleted_at) throw new HttpError(410, "时间线工程已删除");
    const currentVersion = current ? Number(current.version) : 0;
    if (expectedVersion !== currentVersion)
      throw new HttpError(409, `时间线工程已被其他页面更新，当前版本为 ${currentVersion}`);

    const version = currentVersion + 1;
    const dir = resolveStoragePath(settings.root, current?.storage_path || relativePath(userId, projectId));
    await mkdir(dir, { recursive: true });
    const payload: EditorProjectFile = {
      app: "infinite-canvas-editor",
      formatVersion: PROJECT_FORMAT_VERSION,
      version,
      savedAt: new Date().toISOString(),
      project,
    };
    const body = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
    if (body.byteLength > 20 * 1024 * 1024)
      throw new HttpError(413, "时间线工程不能超过 20 MB");

    const filePath = join(dir, PROJECT_FILE);
    const tempPath = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, body);
    const checksum = createHash("sha256").update(body).digest("hex");
    try {
      await rename(tempPath, filePath);
      await db.execute<ResultSetHeader>(
        `INSERT INTO editor_projects
           (id, owner_user_id, title, storage_path, version, content_sha256, size_bytes)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           title = VALUES(title),
           storage_path = VALUES(storage_path),
           version = VALUES(version),
           content_sha256 = VALUES(content_sha256),
           size_bytes = VALUES(size_bytes),
           deleted_at = NULL`,
        [
          projectId,
          userId,
          String(project.title).trim().slice(0, 200),
          current?.storage_path || relativePath(userId, projectId),
          version,
          checksum,
          body.byteLength,
        ],
      );
    } catch (error) {
      await rm(filePath, { force: true }).catch(() => undefined);
      throw error;
    }
    return { version, updatedAt: new Date().toISOString() };
  });
}

export async function deleteEditorProject(
  userId: number,
  projectId: string,
  expectedVersion: number,
) {
  return withLock(projectId, async () => {
    const current = await ownedRow(userId, projectId);
    if (!current || current.deleted_at) throw new HttpError(404, "时间线工程不存在");
    if (expectedVersion !== Number(current.version))
      throw new HttpError(409, "时间线工程版本已变化，请刷新后重试");
    await db.execute(
      "UPDATE editor_projects SET deleted_at = CURRENT_TIMESTAMP(3), version = version + 1 WHERE id = ?",
      [projectId],
    );
    return { deleted: true };
  });
}
