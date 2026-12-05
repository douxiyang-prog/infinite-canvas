/** KJ Pipeline 门户 MySQL 验证 — 镜像 cgtwq-master 的 core/mysql_auth.py（只读，不建表不改数据）。 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { CONFIG_DIR } from "../config.js";

export type PortalUser = {
    username: string;
    displayName: string;
    role: "admin" | "vendor";
    cgtwArtist: string;
    aliases: string[];
    /** 规范化后的制作人名（cgtw_artist + 别名），用于"我的任务"匹配，可能为空。 */
    linkedNames: string[];
};

export type PortalAuthResult =
    | { ok: true; user: PortalUser; allowed: string[] | null } // allowed 为 null 表示 admin，不过滤项目
    | { ok: false; status: 401 | 502; message: string };

const PORTAL_DEFAULTS = { mysqlHost: "192.168.1.68", mysqlPort: 3306, mysqlDb: "kj_pipeline", mysqlUser: "wb", mysqlPassword: "" };
const ROBOT_DEFAULTS = { server: "192.168.1.251", account: "", password: "" };

type Settings = {
    portal?: Partial<typeof PORTAL_DEFAULTS>;
    robot?: Partial<typeof ROBOT_DEFAULTS>;
    /** master 配置文件路径（master 未按默认位置安装时手动指定，例如开发仓库里的 config.json）。 */
    masterConfigPath?: string;
};

function readJson<T>(file: string): T | null {
    try {
        return JSON.parse(fs.readFileSync(file, "utf8")) as T;
    } catch {
        return null;
    }
}

/** 内置默认值 < ~/.infinite-canvas/cgtw-settings.json（与 master 的分层配置同思路的简化版）。 */
function settings(): Settings {
    return readJson<Settings>(path.join(CONFIG_DIR, "cgtw-settings.json")) || {};
}

/**
 * master（CGTeamWork Toolkit）的机器人账号和门户 MySQL 配置，免去画布端重复填写。
 * 读取顺序：%PROGRAMDATA%、%APPDATA% 下的 CGTeamWorkToolkit/config.json，
 * 再读 cgtw-settings.json 可选的 masterConfigPath（master 开发仓库等非标准位置）。
 */
function masterConfig(): Record<string, unknown> {
    const files = [process.env.PROGRAMDATA && path.join(process.env.PROGRAMDATA, "CGTeamWorkToolkit", "config.json"), path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "CGTeamWorkToolkit", "config.json")];
    const explicit = settings().masterConfigPath;
    if (explicit) files.push(explicit);
    return files.reduce<Record<string, unknown>>((merged, file) => (file && fs.existsSync(file) ? { ...merged, ...(readJson<Record<string, unknown>>(file) || {}) } : merged), {});
}

/** CGTW 机器人账号（master 配置 < cgtw-settings.json 的 robot）。 */
export function robotConfig() {
    const master = masterConfig();
    return {
        ...ROBOT_DEFAULTS,
        ...(master.cgtw_server ? { server: String(master.cgtw_server) } : {}),
        ...(master.cgtw_account ? { account: String(master.cgtw_account) } : {}),
        ...(master.cgtw_password ? { password: String(master.cgtw_password) } : {}),
        ...settings().robot,
    };
}

/** 门户 MySQL 连接（master 配置 < cgtw-settings.json 的 portal）。 */
function portalConfig() {
    const master = masterConfig();
    const fromMaster = {
        ...(master.mysql_host ? { mysqlHost: String(master.mysql_host) } : {}),
        ...(master.mysql_port ? { mysqlPort: Number(master.mysql_port) } : {}),
        ...(master.mysql_db ? { mysqlDb: String(master.mysql_db) } : {}),
        ...(master.mysql_user ? { mysqlUser: String(master.mysql_user) } : {}),
        ...(master.mysql_password ? { mysqlPassword: String(master.mysql_password) } : {}),
    };
    return { ...PORTAL_DEFAULTS, ...fromMaster, ...settings().portal };
}

export function normalizeName(name: string) {
    return String(name).replace(/\s/g, "").toLowerCase();
}

function buildUser(row: Record<string, unknown>): PortalUser {
    let aliases: unknown[] = [];
    try {
        const parsed = JSON.parse(String(row.cgtw_aliases_json || "[]"));
        if (Array.isArray(parsed)) aliases = parsed;
    } catch {
        aliases = [];
    }
    const cgtwArtist = String(row.cgtw_artist || "");
    const linked = new Set<string>();
    if (cgtwArtist) linked.add(normalizeName(cgtwArtist));
    for (const alias of aliases) if (alias) linked.add(normalizeName(String(alias)));
    linked.delete("");
    return {
        username: String(row.username),
        displayName: String(row.display_name || row.username),
        role: String(row.role || "vendor").toLowerCase() === "admin" ? "admin" : "vendor",
        cgtwArtist,
        aliases: aliases.map(String).filter(Boolean),
        linkedNames: [...linked],
    };
}

async function connectPortal() {
    let mysql: typeof import("mysql2/promise");
    try {
        mysql = await import("mysql2/promise");
    } catch {
        return null;
    }
    const cfg = portalConfig();
    try {
        return await mysql.createConnection({
            host: cfg.mysqlHost,
            port: Number(cfg.mysqlPort) || 3306,
            user: cfg.mysqlUser,
            password: cfg.mysqlPassword,
            database: cfg.mysqlDb,
            charset: "utf8mb4",
            connectTimeout: 5000,
        });
    } catch {
        return null;
    }
}

async function projectAccess(conn: import("mysql2/promise").Connection, username: string) {
    const [access] = await conn.execute({ sql: "SELECT project_db FROM project_access WHERE username = ?", values: [username], timeout: 15000 });
    return (access as Record<string, unknown>[]).map((item) => String(item.project_db || "").trim()).filter(Boolean);
}

/** 验 portal_users 凭据并读 project_access（单连接，同 master 的 authenticate）。 */
export async function authenticatePortal(username: string, password: string): Promise<PortalAuthResult> {
    username = (username || "").trim();
    if (!username) return { ok: false, status: 401, message: "账号或密码错误" };

    const conn = await connectPortal();
    if (!conn) return { ok: false, status: 502, message: "无法连接用户数据库，请检查网络、依赖或联系管理员" };
    try {
        const [rows] = await conn.execute({ sql: "SELECT username, password, display_name, role, cgtw_artist, cgtw_aliases_json FROM portal_users WHERE username = ?", values: [username], timeout: 15000 });
        const row = (rows as Record<string, unknown>[])[0];
        if (!row || String(row.password) !== password) return { ok: false, status: 401, message: "账号或密码错误" };
        const user = buildUser(row);
        return { ok: true, user, allowed: user.role === "admin" ? null : await projectAccess(conn, username) };
    } catch {
        return { ok: false, status: 502, message: "查询用户失败，请检查用户数据库配置" };
    } finally {
        await conn.end().catch(() => undefined);
    }
}

/**
 * 免密读取门户身份（自动登录用）：按用户名查 portal_users，不校验密码。
 * 数据库不可达或用户不存在时返回 null，自动登录按"无身份"继续，不影响 CGTW 使用。
 */
export async function lookupPortalUser(username: string): Promise<{ user: PortalUser; allowed: string[] | null } | null> {
    username = (username || "").trim();
    if (!username) return null;
    const conn = await connectPortal();
    if (!conn) return null;
    try {
        const [rows] = await conn.execute({ sql: "SELECT username, display_name, role, cgtw_artist, cgtw_aliases_json FROM portal_users WHERE username = ?", values: [username], timeout: 15000 });
        const row = (rows as Record<string, unknown>[])[0];
        if (!row) return null;
        const user = buildUser(row);
        return { user, allowed: user.role === "admin" ? null : await projectAccess(conn, username) };
    } catch {
        return null;
    } finally {
        await conn.end().catch(() => undefined);
    }
}
