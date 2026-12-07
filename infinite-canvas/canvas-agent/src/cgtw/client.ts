import { authenticatePortal, lookupPortalUser, robotConfig, type PortalUser } from "./portal.js";

export type Session = {
    server: string;
    token: string;
    accountId: string;
    name: string;
    mode: "desktop" | "password" | "portal" | "robot";
    /** 门户登录时的门户用户；原生两种模式为 null。 */
    user: PortalUser | null;
    /** 门户 vendor 可访问的项目库；admin 和原生模式为 null（不过滤）。 */
    allowed: string[] | null;
    /** 门户模式 token 过期时自动重登用的机器人凭据，仅存内存。 */
    robot?: { server: string; account: string; password: string };
};

export class CgtwError extends Error {
    readonly status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

const DESKTOP_PORT = Number(process.env.CGTW_CLIENT_PORT) || 64999;
const VIDEO_EXT = new Set(["mov", "mp4", "m4v", "webm", "mkv", "avi"]);
const TASK_SIGNS = ["task.entity", "task.status", "task.pipeline", "task.artist", "shot.entity", "shot.frame", "eps.entity", "task.last_submit_time", "task.start_date", "task.finish_time"];

/** 通过本机 CGTW 客户端的 WebSocket 读取已登录的 token，不需要密码。 */
export function desktopLogin(): Promise<Session> {
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${DESKTOP_PORT}`);
        const fail = (message: string) => {
            ws.close();
            reject(new CgtwError(502, message));
        };
        ws.onerror = () => fail("无法连接本机 CGTW 客户端，请确认客户端已启动并登录");
        ws.onopen = () => ws.send(JSON.stringify({ sign: "main_widget", method: "get_login_data", type: "get", database: "main_widget", module: "main_widget" }));
        ws.onmessage = (event) => {
            try {
                let data = JSON.parse(String(event.data)).data;
                if (typeof data === "string") data = JSON.parse(data);
                if (!data?.token || !data.server_ip) throw new Error();
                ws.close();
                resolve({ server: data.server_ip, token: data.token, accountId: data.account_id, name: data.account_name || data.account || "", mode: "desktop", user: null, allowed: null });
            } catch {
                fail("本机 CGTW 客户端尚未登录");
            }
        };
    });
}

export type TaskQuery = { db: string; mine: boolean; q: string; eps: string; pipeline: string; status: string; offset: number; limit: number };

export class CgtwClient {
    session: Session | null = null;

    /** 自动登录：用机器人账号（配置同 master）登 api.php，并按画布登录用户名免密映射门户身份；都不需要用户输入。 */
    async login(input: { server?: string; account?: string; password?: string; portalAccount?: string; portalPassword?: string; canvasUser?: string }) {
        // 门户登录：验门户凭据后用机器人账号登 api.php（同 cgtwq-master）
        if (input.portalAccount !== undefined || input.portalPassword !== undefined) {
            if (!String(input.portalAccount || "").trim() || !input.portalPassword) throw new CgtwError(400, "请输入用户名和密码");
            const auth = await authenticatePortal(String(input.portalAccount).trim(), String(input.portalPassword));
            if (!auth.ok) throw new CgtwError(auth.status, auth.message);
            const robot = robotConfig();
            const server = robot.server.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
            if (!server || !robot.account || !robot.password) throw new CgtwError(400, "未配置 CGTW 机器人账号，请在 ~/.infinite-canvas/cgtw-settings.json 的 robot 里配置服务器地址、账号和密码");
            const data = await this.post(server, "", "account", "login", { account: robot.account, password: robot.password });
            this.session = {
                server,
                token: data.token,
                accountId: data.account_id,
                name: auth.user.displayName,
                mode: "portal",
                user: auth.user,
                allowed: auth.allowed,
                robot: { server, account: robot.account, password: robot.password },
            };
            return this.session;
        }
        // 自动登录：机器人账号（读取 master 配置）直接登 CGTW，画布用户名免密映射门户身份，失败按无身份处理
        if (input.canvasUser !== undefined) {
            const robot = robotConfig();
            const server = robot.server.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
            if (!server || !robot.account || !robot.password) throw new CgtwError(400, "未配置 CGTW 机器人账号，请在 master 管理设置或 ~/.infinite-canvas/cgtw-settings.json 的 robot 里配置");
            const identity = await lookupPortalUser(input.canvasUser);
            const data = await this.post(server, "", "account", "login", { account: robot.account, password: robot.password });
            this.session = {
                server,
                token: data.token,
                accountId: data.account_id,
                name: identity?.user.displayName || data.name || robot.account,
                mode: "robot",
                user: identity?.user ?? null,
                allowed: identity?.allowed ?? null,
                robot: { server, account: robot.account, password: robot.password },
            };
            return this.session;
        }
        if (!input.account) {
            this.session = await desktopLogin();
        } else {
            if (!input.server || !input.password) throw new CgtwError(400, "请填写服务器地址、账号和密码");
            const server = input.server.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
            const data = await this.post(server, "", "account", "login", { account: input.account, password: input.password });
            this.session = { server, token: data.token, accountId: data.account_id, name: data.name || input.account, mode: "password", user: null, allowed: null };
        }
        // 任务的制作人字段存的是显示名，桌面客户端返回的是账号名，所以统一再查一次显示名（门户模式直接用门户显示名，不需要查）
        const [account] = await this.call("account", "get_filter", { sign_array: ["account.name"], sign_filter_array: [["account.id", "=", this.session.accountId]], order_sign_array: [], limit: "1", start_num: "" });
        if (account?.["account.name"]) this.session.name = account["account.name"];
        return this.session;
    }

    logout() {
        this.session = null;
    }

    /** 调用 CGTW api.php；登录态过期时自动重登一次：本机客户端模式重读客户端登录态，门户模式用机器人账号重登（同 master 的续期行为）。 */
    async call(controller: string, method: string, data: Record<string, unknown> = {}, retry = true): Promise<any> {
        const session = this.session;
        if (!session) throw new CgtwError(401, "尚未登录 CGTW");
        try {
            return await this.post(session.server, session.token, controller, method, data);
        } catch (error) {
            if (retry && error instanceof CgtwError && error.status === 401) {
                if (session.mode === "desktop") {
                    this.session = await desktopLogin();
                } else if ((session.mode === "portal" || session.mode === "robot") && session.robot) {
                    const fresh = await this.post(session.robot.server, "", "account", "login", { account: session.robot.account, password: session.robot.password });
                    this.session = { ...session, token: fresh.token, accountId: fresh.account_id };
                }
                return this.call(controller, method, data, false);
            }
            throw error;
        }
    }

    private async post(server: string, token: string, controller: string, method: string, data: Record<string, unknown>) {
        const payload = { ...data, controller, method, app: "api", token, language: "zh" };
        const response = await fetch(`http://${server}/api.php`, {
            method: "POST",
            headers: token ? { cookie: `token=${token}` } : {},
            body: new URLSearchParams({ data: JSON.stringify(payload) }),
        });
        const result = (await response.json().catch(() => null)) as { code?: string; data?: any } | null;
        if (!result) throw new CgtwError(502, "CGTW 服务器返回了无法识别的内容");
        if (result.code === "2") throw new CgtwError(401, "CGTW 登录已过期");
        if (result.code !== "1") throw new CgtwError(400, typeof result.data === "string" ? result.data : "CGTW 请求失败");
        return result.data;
    }

    async projects() {
        const rows: any[] = await this.call("project", "get_filter", { sign_array: ["project.entity", "project.full_name", "project.database", "project.status"], sign_filter_array: [], order_sign_array: [], limit: "5000", start_num: "" });
        // 门户 vendor 按 project_access 过滤（同 master 的项目浏览）；admin 和原生模式不过滤
        const allowed = this.session ? this.session.allowed : null;
        return rows.filter((row) => allowed === null || allowed.includes(row["project.database"])).map((row) => ({ db: row["project.database"], code: row["project.entity"], name: row["project.full_name"], status: row["project.status"] }));
    }

    async statusColors(db: string): Promise<Record<string, string>> {
        return (await this.call("status", "get_status_and_color", { db })) || {};
    }

    async tasks(query: TaskQuery, options: { allowAll?: boolean } = {}) {
        const session = this.session;
        const user = session?.user ?? null; // 门户登录或自动登录映射到的门户用户
        const vendor = !!user && user.role !== "admin";
        // 有门户身份时按制作人名 + 别名做 has 子串匹配（同 master）；原生模式沿用显示名精确匹配
        const mine = user ? user.linkedNames : session?.name ? [session.name] : [];
        // vendor 默认只能看自己的任务；剪辑台可显式请求项目内全部任务，但仍受 project_access 限制
        if (vendor && !mine.length && (query.mine || !options.allowAll)) return { total: 0, items: [] };
        if (options.allowAll && session?.allowed && !session.allowed.includes(query.db)) return { total: 0, items: [] };
        const filterMine = options.allowAll ? query.mine : vendor || query.mine;
        const base = { db: query.db, module: "shot", sign_filter_array: taskFilter({ ...query, mine: filterMine }, mine, !!user) };
        const [rows, total] = await Promise.all([
            this.call("task", "get_filter", { ...base, sign_array: TASK_SIGNS, order_sign_array: ["eps.entity", "shot.entity", "task.pipeline"], limit: String(query.limit), start_num: String(query.offset) }),
            this.call("task", "count", base),
        ]);
        return { total: Number(total) || 0, items: (rows as any[]).map(toTask) };
    }

    async facets(db: string) {
        const distinct = async (sign: string) => ((await this.call("task", "distinct", { db, module: "shot", distinct_sign: sign, sign_filter_array: [], order_sign_array: [] })) as string[]).filter(Boolean);
        const [eps, pipelines, statuses] = await Promise.all([distinct("eps.entity"), distinct("task.pipeline"), distinct("task.status")]);
        return { eps, pipelines, statuses };
    }

    async notes(db: string, taskId: string) {
        const rows: any[] = await this.call("note", "get_filter", { db, field_array: ["#id", "time", "dom_text", "type", "from_account_id", "version", "filename"], filter_array: [["#link_id", "=", taskId]], order_field_array: ["time"], limit: "500" });
        const ids = [...new Set(rows.map((row) => row.from_account_id).filter(Boolean))];
        const names = new Map<string, string>();
        if (ids.length) {
            const accounts: any[] = await this.call("account", "get_filter", { sign_array: ["account.name"], sign_filter_array: [["account.id", "in", ids]], order_sign_array: [], limit: "5000", start_num: "" });
            for (const account of accounts) names.set(account.id, account["account.name"]);
        }
        return rows.map((row) => ({ id: row["#id"], time: row.time, type: row.type, author: names.get(row.from_account_id) || "", version: row.version, filename: row.filename, ...parseDomText(row.dom_text, this.session!.server) }));
    }

    async task(db: string, id: string) {
        const rows: any[] = await this.call("task", "get", { db, module: "shot", sign_array: TASK_SIGNS, id_array: [id], order_sign_array: [], limit: "1" });
        if (!rows?.length) throw new CgtwError(404, "任务不存在");
        return toTask({ ...rows[0], id });
    }

    /** 文件框设置：目录、命名规则、版本列表、是否走提交流程等。 */
    async filebox(db: string, taskId: string, sign: string, os: string): Promise<Record<string, any> | null> {
        const data = await this.call("task", "get_sign_filebox", { db, module: "shot", id: taskId, os, filebox_sign: sign }).catch(() => null);
        return data && typeof data === "object" && data["#id"] ? data : null;
    }

    /** 文件框下已有 CGTW 版本的真实文件名版本号；版本记录号会被重复提交推高，不能当作文件版本号。 */
    async versionTokens(db: string, filebox: Record<string, any>): Promise<number[] | null> {
        const ids = Object.keys(filebox.version_id_list || {});
        if (!ids.length) return null;
        const files = await this.call("file", "get_version_file", { db, version_id_array: ids }).catch(() => null);
        if (!Array.isArray(files)) return null;
        const tokens = new Set<number>();
        for (const file of files) {
            const match = /_v(\d{1,4})/i.exec(String(file?.path || file?.["file.path"] || ""));
            if (match) tokens.add(Number(match[1]));
        }
        return [...tokens];
    }

    createFile(args: { db: string; taskId: string; versionId: string; path: string; size: number; modifyTime: string; os: string; serverId: string; submitDir: string }) {
        return this.call("file", "create", {
            db: args.db,
            module: "shot",
            module_type: "task",
            link_id: args.taskId,
            version_id: args.versionId,
            os: args.os,
            file_data_array: [{ path: args.path, size: String(args.size), modify_time: args.modifyTime }],
            meta_data_array: {},
            ...(args.serverId ? { server_id: args.serverId } : {}),
            ...(args.submitDir ? { submit_dir: args.submitDir } : {}),
            is_from_api: process.platform !== "win32",
        });
    }

    createClientVersion(args: { db: string; taskId: string; sign: string; submitDir: string; submitPath: string; serverId: string; fields: Record<string, string> }) {
        return this.call("version", "client_create", { db: args.db, link_id: args.taskId, sign: args.sign, submit_dir: args.submitDir, submit_path_array: [args.submitPath], server_id: args.serverId, field_data_array: args.fields });
    }

    workflowSubmit(args: { db: string; taskId: string; filebox: Record<string, any>; versionId: string }) {
        return this.call("work_flow", "submit", { db: args.db, module: "shot", task_id: args.taskId, filebox_id: args.filebox["#id"], dom_array: [], version_id: args.versionId, note_argv: {}, qc_account_id: args.filebox.reviewer_account_id || "" });
    }

    setTaskField(db: string, taskId: string, sign: string, value: string) {
        return this.call("task", "set", { db, module: "shot", module_type: "task", id_array: [taskId], sign_data_array: { [sign]: value }, exec_event_filter: true });
    }
}

/** 把筛选条件拼成 CGTW 过滤 DSL：条件之间用 "and" 连接，多字段搜索用括号包住 "or"。
 * mineNames 为多个制作人名时用 "has" 子串匹配（同 master，任务制作人可能是一串逗号分隔的名字）。 */
export function taskFilter(query: TaskQuery, mineNames: string[], hasMatch: boolean) {
    const conditions: unknown[][] = [];
    const names = mineNames.filter(Boolean);
    const op = hasMatch ? "has" : "=";
    if (query.mine && names.length === 1) conditions.push([["task.artist", op, names[0]]]);
    else if (query.mine && names.length > 1) conditions.push(["(", ...names.flatMap((name, index) => (index ? ["or", ["task.artist", op, name]] : [["task.artist", op, name]])), ")"]);
    if (query.eps) conditions.push([["eps.entity", "=", query.eps]]);
    if (query.pipeline) conditions.push([["task.pipeline", "=", query.pipeline]]);
    if (query.status) conditions.push([["task.status", "=", query.status]]);
    if (query.q) conditions.push(["(", ["shot.entity", "has", query.q], "or", ["task.artist", "has", query.q], ")"]);
    return conditions.flatMap((item, index) => (index ? ["and", ...item] : item));
}

function toTask(row: Record<string, string>) {
    return { id: row.id, shot: row["shot.entity"], eps: row["eps.entity"], pipeline: row["task.pipeline"], status: row["task.status"], artist: row["task.artist"], frame: Number(row["shot.frame"]) || 0, lastSubmit: row["task.last_submit_time"], startDate: row["task.start_date"], finishTime: row["task.finish_time"] };
}

/** 批注内容 dom_text 是 [{type:"text",content}, {type:"image",max,min}] 数组，文字合并，附件转成绝对地址。 */
export function parseDomText(domText: string, server: string) {
    let items: any[] = [];
    try {
        items = JSON.parse(domText || "[]");
    } catch {
        items = [{ type: "text", content: domText }];
    }
    const absolute = (path: string) => (path?.startsWith("/") ? `http://${server}${path}` : path);
    const text = items.filter((item) => item.type === "text").map((item) => item.content).join("\n");
    const medias = items
        .filter((item) => item.max)
        .map((item) => ({ type: item.type === "video" || VIDEO_EXT.has(String(item.max).split(".").pop()!.toLowerCase()) ? ("video" as const) : ("image" as const), url: absolute(item.max), thumb: absolute(item.min || item.max) }));
    return { text, medias };
}
