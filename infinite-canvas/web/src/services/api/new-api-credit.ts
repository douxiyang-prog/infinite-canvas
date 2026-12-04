import type { ModelChannel } from "@/stores/use-config-store";

export type CreditUsage = {
    used: number;
    total: number;
    displayType: "CNY" | "USD" | "TOKENS" | "CUSTOM";
    symbol?: string;
    unlimited: boolean;
};

export function sortChannelsByUsage(channels: ModelChannel[], balances: Record<string, CreditUsage | null | undefined>) {
    return channels
        .map((item, index) => ({ item, index, usage: balances[item.id] }))
        .sort((left, right) => {
            if (!left.usage && !right.usage) return left.index - right.index;
            if (!left.usage) return 1;
            if (!right.usage) return -1;
            const leftRemaining = left.usage.unlimited ? Number.POSITIVE_INFINITY : Math.max(0, left.usage.total - left.usage.used);
            const rightRemaining = right.usage.unlimited ? Number.POSITIVE_INFINITY : Math.max(0, right.usage.total - right.usage.used);
            return rightRemaining - leftRemaining || left.index - right.index;
        })
        .map(({ item }) => item);
}

export async function fetchCreditUsage(channel: ModelChannel, signal: AbortSignal): Promise<CreditUsage> {
    if (!channel.baseUrl.trim() || !channel.apiKey.trim()) throw new Error("New API channel is not configured");

    const baseUrl = new URL(channel.baseUrl.trim(), window.location.origin);
    const root = `${baseUrl.origin}${baseUrl.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "")}`;
    const headers = { Authorization: `Bearer ${channel.apiKey}` };
    const options: RequestInit = { headers, signal, cache: "no-store", credentials: "omit" };
    const [site, subscriptionResponse, usageResponse] = await Promise.all([
        fetch(`${root}/api/status`, { signal, cache: "no-store", credentials: "omit" })
            .then((response) => (response.ok ? response.json() : null))
            .catch(() => null),
        fetch(`${root}/v1/dashboard/billing/subscription`, options),
        fetch(`${root}/v1/dashboard/billing/usage`, options),
    ]);
    if (!subscriptionResponse.ok || !usageResponse.ok) throw new Error(`New API billing request failed: ${subscriptionResponse.status}/${usageResponse.status}`);

    const [subscription, usage] = await Promise.all([subscriptionResponse.json(), usageResponse.json()]);
    if (subscription?.error || usage?.error) throw new Error(subscription?.error?.message || usage?.error?.message || "New API billing error");

    const total = Number(subscription?.hard_limit_usd);
    const used = Number(usage?.total_usage) / 100;
    if (!Number.isFinite(total) || total < 0 || !Number.isFinite(used) || used < 0) throw new Error("Invalid New API billing response");
    const configuredType = String(site?.data?.quota_display_type || "CNY").toUpperCase();
    const displayType = configuredType === "USD" || configuredType === "TOKENS" || configuredType === "CUSTOM" ? configuredType : "CNY";
    const unlimited = total === 100_000_000;
    // 自定义货币由后台按 1 USD = X 自定义货币 配置，账单接口返回的仍是 USD 金额。
    const customRate = displayType === "CUSTOM" ? Number(site?.data?.custom_currency_exchange_rate) || 1 : 1;
    const symbol = displayType === "CUSTOM" ? String(site?.data?.custom_currency_symbol || "¤") : undefined;
    return { used: used * customRate, total: total * customRate, displayType, symbol, unlimited };
}
