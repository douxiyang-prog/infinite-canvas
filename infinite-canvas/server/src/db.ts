import mysql, {
  type ResultSetHeader,
  type RowDataPacket,
} from "mysql2/promise";

import { config } from "./config";
import {
  hashPassword,
  validateDisplayName,
  validateUsername,
} from "./password";

export const db = mysql.createPool({
  host: config.mysqlHost,
  port: config.mysqlPort,
  database: config.mysqlDatabase,
  user: config.mysqlUser,
  password: config.mysqlPassword,
  charset: "utf8mb4",
  connectionLimit: 10,
  waitForConnections: true,
});

export async function migrate() {
  for (const migration of [
    "001_users.sql",
    "002_storage.sql",
    "003_user_channels.sql",
    "004_team_projects.sql",
    "005_project_scenes.sql",
    "006_editor_projects.sql",
  ]) {
    const schema = await Bun.file(
      new URL(`../sql/${migration}`, import.meta.url),
    ).text();
    const statements = schema
      .replace(/^\s*--.*$/gm, "")
      .split(";")
      .map((statement) => statement.trim())
      .filter(Boolean);
    for (const statement of statements) await db.query(statement);
  }
  const [cgtwModuleColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM users LIKE 'can_use_cgtw'");
  if (!cgtwModuleColumns.length) {
    await db.query(
      "ALTER TABLE users ADD COLUMN can_use_cgtw TINYINT(1) NOT NULL DEFAULT 0 AFTER role",
    );
  }
  const [editorModuleColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM users LIKE 'can_use_editor'");
  if (!editorModuleColumns.length) {
    await db.query(
      "ALTER TABLE users ADD COLUMN can_use_editor TINYINT(1) NOT NULL DEFAULT 0 AFTER can_use_cgtw",
    );
  }
  const [columns] = await db.query<Array<RowDataPacket & { Field: string }>>(
    "SHOW COLUMNS FROM app_settings LIKE 'login_background'",
  );
  if (!columns.length) {
    await db.query(
      "ALTER TABLE app_settings ADD COLUMN login_background VARCHAR(20) NOT NULL DEFAULT 'original' AFTER company_name",
    );
  }
  const [logoOffsetXColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM app_settings LIKE 'login_logo_offset_x'");
  if (!logoOffsetXColumns.length) {
    await db.query(
      "ALTER TABLE app_settings ADD COLUMN login_logo_offset_x SMALLINT NOT NULL DEFAULT 0 AFTER login_background",
    );
  }
  const [logoOffsetYColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM app_settings LIKE 'login_logo_offset_y'");
  if (!logoOffsetYColumns.length) {
    await db.query(
      "ALTER TABLE app_settings ADD COLUMN login_logo_offset_y SMALLINT NOT NULL DEFAULT 0 AFTER login_logo_offset_x",
    );
  }
  const [darkLogoDataColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM app_settings LIKE 'dark_logo_data'");
  if (!darkLogoDataColumns.length) {
    await db.query(
      "ALTER TABLE app_settings ADD COLUMN dark_logo_data MEDIUMBLOB NULL AFTER logo_updated_at",
    );
  }
  const [darkLogoMimeColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM app_settings LIKE 'dark_logo_mime'");
  if (!darkLogoMimeColumns.length) {
    await db.query(
      "ALTER TABLE app_settings ADD COLUMN dark_logo_mime VARCHAR(64) NULL AFTER dark_logo_data",
    );
  }
  const [darkLogoUpdatedColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM app_settings LIKE 'dark_logo_updated_at'");
  if (!darkLogoUpdatedColumns.length) {
    await db.query(
      "ALTER TABLE app_settings ADD COLUMN dark_logo_updated_at DATETIME(3) NULL AFTER dark_logo_mime",
    );
  }
  const [canvasProjectColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM canvas_projects LIKE 'team_project_id'");
  if (!canvasProjectColumns.length) {
    await db.query(
      "ALTER TABLE canvas_projects ADD COLUMN team_project_id VARCHAR(32) NULL AFTER owner_user_id, ADD KEY idx_canvas_projects_team_project (team_project_id, updated_at)",
    );
  }
  const [canvasFileColumns] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM canvas_files LIKE 'team_project_id'");
  if (!canvasFileColumns.length) {
    await db.query(
      "ALTER TABLE canvas_files ADD COLUMN team_project_id VARCHAR(32) NULL AFTER project_id, ADD KEY idx_canvas_files_team_project (team_project_id, area)",
    );
  }
  const [sceneColumn] = await db.query<
    Array<RowDataPacket & { Field: string }>
  >("SHOW COLUMNS FROM canvas_projects LIKE 'scene_id'");
  if (!sceneColumn.length) {
    await db.query(
      "ALTER TABLE canvas_projects ADD COLUMN scene_id VARCHAR(32) NULL AFTER team_project_id, ADD KEY idx_canvas_projects_scene (scene_id, updated_at)",
    );
  }
}

export async function bootstrapAdmin() {
  const [rows] = await db.query<Array<RowDataPacket & { count: number }>>(
    "SELECT COUNT(*) AS count FROM users",
  );
  if (Number(rows[0]?.count || 0) > 0) return;
  if (!config.bootstrapUsername || !config.bootstrapPassword) {
    console.warn(
      "用户表为空；请设置 BOOTSTRAP_ADMIN_USERNAME 和 BOOTSTRAP_ADMIN_PASSWORD 后重启以创建首个管理员",
    );
    return;
  }

  const username = validateUsername(config.bootstrapUsername);
  const displayName = validateDisplayName(config.bootstrapDisplayName);
  const passwordHash = await hashPassword(config.bootstrapPassword);
  await db.execute<ResultSetHeader>(
    "INSERT INTO users (username, display_name, password_hash, role, status) VALUES (?, ?, ?, 'admin', 'active')",
    [username, displayName, passwordHash],
  );
  console.log(`已创建初始管理员：${username}`);
}
