import { useEffect, useRef, useState } from "react";
import { Button, Input, Segmented } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { PlugZap } from "lucide-react";

import { loginCgtw, type CgtwSession } from "@/services/api/cgtw";
import { useUserStore } from "@/stores/use-user-store";

export const CGTW_SESSION_KEY = ["cgtw", "session"];

type LoginMode = "native" | "portal";

// 用户主动退出后，本次浏览不再自动登录（刷新页面可恢复）
const AUTO_SKIP_KEY = "infinite-canvas:cgtw-auto-login-skip";
export const skipCgtwAutoLogin = () => sessionStorage.setItem(AUTO_SKIP_KEY, "1");

/** Agent 不可达或未登录 CGTW 时显示的连接引导。 */
export function CgtwConnect({ session, error, compact }: { session?: CgtwSession; error?: Error | null; compact?: boolean }) {
    const queryClient = useQueryClient();
    const [loginMode, setLoginMode] = useState<LoginMode>("native");
    const [account, setAccount] = useState({ server: "", account: "", password: "" });
    const [portal, setPortal] = useState({ account: "", password: "" });
    const [busy, setBusy] = useState(false);
    const [loginError, setLoginError] = useState("");
    const triedAuto = useRef(false);
    const bridgeReady = !!session;

    const refresh = () => queryClient.invalidateQueries({ queryKey: CGTW_SESSION_KEY });
    const login = async (input: Parameters<typeof loginCgtw>[0]) => {
        setBusy(true);
        setLoginError("");
        try {
            await loginCgtw(input);
            sessionStorage.removeItem(AUTO_SKIP_KEY);
            refresh();
        } catch (loginFailure) {
            setLoginError(loginFailure instanceof Error ? loginFailure.message : "登录失败");
        } finally {
            setBusy(false);
        }
    };

    // 桥接服务已连通但未登录时自动登录：先试本机客户端登录态，再用机器人账号（master 配置）自动登录，都不需要输入
    useEffect(() => {
        if (!bridgeReady || triedAuto.current) return;
        triedAuto.current = true;
        if (sessionStorage.getItem(AUTO_SKIP_KEY)) return;
        void (async () => {
            setBusy(true);
            setLoginError("");
            try {
                try {
                    await loginCgtw({});
                } catch {
                    await loginCgtw({ canvasUser: useUserStore.getState().user?.username || "" });
                }
                refresh();
            } catch (loginFailure) {
                setLoginError(loginFailure instanceof Error ? loginFailure.message : "自动登录失败");
            } finally {
                setBusy(false);
            }
        })();
    }, [bridgeReady]);

    return (
        <div className={compact ? "flex flex-1 items-start justify-center overflow-auto p-2" : "flex flex-1 items-start justify-center overflow-auto p-4"}>
            <div className={compact ? "w-full space-y-3 rounded-xl border border-stone-200 p-3 dark:border-stone-800" : "w-full space-y-5 rounded-xl border border-stone-200 p-5 dark:border-stone-800"}>
                <div className="flex items-center gap-2 text-base font-medium">
                    <PlugZap className="size-4" />
                    连接 CGTW
                </div>
                {bridgeReady ? (
                    <div className="space-y-4">
                        <Segmented
                            block
                            value={loginMode}
                            options={[
                                { value: "native", label: "CGTW 登录" },
                                { value: "portal", label: "门户登录" },
                            ]}
                            onChange={(value) => {
                                setLoginMode(value as LoginMode);
                                setLoginError("");
                            }}
                        />
                        {loginMode === "native" ? (
                            <div className="space-y-4">
                                <p className="text-sm text-stone-500">优先使用本机 CGTW 客户端的登录态，不需要输入密码。</p>
                                <Button type="primary" block loading={busy} onClick={() => login({})}>
                                    使用本机 CGTW 客户端登录
                                </Button>
                                <div className="space-y-2 border-t border-stone-200 pt-4 dark:border-stone-800">
                                    <div className="text-xs text-stone-500">或使用账号密码（密码只保存在桥接服务内存中）</div>
                                    <Input placeholder="服务器地址，例如 192.168.1.251" value={account.server} onChange={(event) => setAccount({ ...account, server: event.target.value })} />
                                    <Input placeholder="账号" value={account.account} onChange={(event) => setAccount({ ...account, account: event.target.value })} />
                                    <Input.Password placeholder="密码" value={account.password} onChange={(event) => setAccount({ ...account, password: event.target.value })} onPressEnter={() => login(account)} />
                                    <Button block disabled={!account.account || !account.password} loading={busy} onClick={() => login(account)}>
                                        账号密码登录
                                    </Button>
                                </div>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                <p className="text-sm text-stone-500">使用 KJ Pipeline 门户账号登录，CGTW 使用机器人账号。</p>
                                <Input placeholder="门户账号" value={portal.account} onChange={(event) => setPortal({ ...portal, account: event.target.value })} />
                                <Input.Password placeholder="门户密码" value={portal.password} onChange={(event) => setPortal({ ...portal, password: event.target.value })} onPressEnter={() => login({ portalAccount: portal.account, portalPassword: portal.password })} />
                                <Button block disabled={!portal.account || !portal.password} loading={busy} onClick={() => login({ portalAccount: portal.account, portalPassword: portal.password })}>
                                    门户登录
                                </Button>
                            </div>
                        )}
                        {loginError ? <p className="text-sm text-red-500">{loginError}</p> : null}
                    </div>
                ) : (
                    <div className="space-y-3">
                        <p className="text-sm text-stone-500">{error?.message || "未连接本机 Canvas Agent。"}</p>
                        <p className="text-sm text-stone-500">CGTW 功能由本机 Canvas Agent Manager 提供：请启动 Manager，并在右上角 Agent 面板里连接一次本机 Agent（和使用 Agent 对话的连接方式相同）。</p>
                        <Button type="primary" block onClick={refresh}>
                            重新检测
                        </Button>
                    </div>
                )}
            </div>
        </div>
    );
}
