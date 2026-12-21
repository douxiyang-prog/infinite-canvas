import { Parser } from "expr-eval";

import { inferMediaRatio, inferMediaScale, readMediaDimensions } from "@/lib/media-size";
import { buildVideoBillingUsage, type VideoBillingUsage } from "@/lib/video-generation-estimate";
import { modelOptionName, type AiConfig } from "@/stores/use-config-store";
import type { CanvasGenerationMode } from "@/types/canvas";

type PricingVariant = {
    plugin_key?: string;
    plugin_name?: string;
    billing_expr?: string;
};

type ModelPricing = {
    model_name?: string;
    model_price?: number;
    billing_expr?: string;
    billing_plugin_variants?: PricingVariant[];
};

export type GenerationCostEstimate = {
    total: number;
    unit: number;
    imageCount: number;
    currency: "CNY" | "USD" | "CUSTOM";
    symbol?: string;
    source?: string;
    usage?: Pick<VideoBillingUsage, "seconds" | "resolution" | "automatic">;
};

type GenerationCostRequest = {
    config: AiConfig;
    mode: CanvasGenerationMode;
    count: number;
    hasVideoReference?: boolean;
    referenceVideoSeconds?: number;
    referenceImageCount?: number;
    layerDecomposition?: boolean;
    signal: AbortSignal;
};

export async function fetchGenerationCost({ config, mode, count, hasVideoReference = false, referenceVideoSeconds = 0, referenceImageCount = 0, layerDecomposition = false, signal }: GenerationCostRequest): Promise<GenerationCostEstimate | null> {
    const channelBaseUrl = config.baseUrl.trim();
    if (!channelBaseUrl || !config.apiKey.trim()) return null;

    const baseUrl = new URL(channelBaseUrl, window.location.origin);
    const root = `${baseUrl.origin}${baseUrl.pathname.replace(/\/+$/, "").replace(/\/v1$/i, "")}`;
    const [siteResponse, pricingResponse] = await Promise.all([fetch(`${root}/api/status`, { signal, cache: "no-store", credentials: "omit" }), fetch(`${root}/api/pricing`, { signal, cache: "no-store", credentials: "omit" })]);
    if (!siteResponse.ok || !pricingResponse.ok) throw new Error("New API pricing is unavailable");

    const [site, pricing] = await Promise.all([siteResponse.json(), pricingResponse.json()]);
    const model = modelOptionName(config.model || (mode === "video" ? config.videoModel : config.imageModel));
    const modelPricing = Array.isArray(pricing?.data) ? pricing.data.find((item: ModelPricing) => item.model_name === model) : undefined;
    if (!modelPricing) return null;

    const imageCount = Math.max(1, Math.floor(count));
    const videoUsage = mode === "video" ? buildVideoBillingUsage(config, hasVideoReference, referenceVideoSeconds) : undefined;
    const usage: Record<string, unknown> = videoUsage || imageBillingUsage(config, imageCount, referenceImageCount, layerDecomposition);
    const pluginPricing = pluginPricingEstimate(modelPricing, usage, videoUsage);
    const expressions = pricingExpressions(modelPricing);
    let totalUsd = pluginPricing?.totalUsd;
    if (totalUsd === undefined) {
        let unitUsd = expressions.map((expression) => evaluateBillingExpression(expression, usage, videoUsage)).find((value): value is number => value !== null);
        if (unitUsd === undefined) {
            const fixedMatch = expressions.map((expression) => expression.match(/fixed\(\s*([0-9.]+)\s*\)/i)).find(Boolean);
            unitUsd = fixedMatch ? Number(fixedMatch[1]) : undefined;
        }
        if (unitUsd === undefined && !expressions.length && Number.isFinite(modelPricing.model_price) && Number(modelPricing.model_price) >= 0) {
            unitUsd = Number(modelPricing.model_price);
        }
        if (unitUsd === undefined || !Number.isFinite(unitUsd) || unitUsd < 0) return null;
        totalUsd = unitUsd * (mode === "image" ? imageCount : 1);
    }

    const displayType = String(site?.data?.quota_display_type || "CNY").toUpperCase();
    const exchangeRate = Number(site?.data?.usd_exchange_rate || 7.3);
    const customRate = Number(site?.data?.custom_currency_exchange_rate) || 1;
    const customSymbol = String(site?.data?.custom_currency_symbol || "¤");
    const currency = displayType === "USD" ? "USD" : displayType === "CUSTOM" ? "CUSTOM" : "CNY";
    const multiplier = currency === "USD" ? 1 : currency === "CUSTOM" ? customRate : exchangeRate;
    const total = totalUsd * multiplier;
    const unit = total / (mode === "image" ? imageCount : 1);
    return {
        unit,
        total,
        imageCount,
        currency,
        ...(currency === "CUSTOM" ? { symbol: customSymbol } : {}),
        ...(pluginPricing?.source ? { source: pluginPricing.source } : {}),
        ...(videoUsage ? { usage: { seconds: videoUsage.seconds, resolution: videoUsage.resolution, automatic: videoUsage.automatic } } : {}),
    };
}

function pluginPricingEstimate(pricing: ModelPricing, usage: Record<string, unknown>, videoUsage?: VideoBillingUsage) {
    for (const variant of pricing.billing_plugin_variants || []) {
        const expression = variant.billing_expr?.trim();
        if (!expression) continue;
        const totalUsd = evaluateBillingExpression(expression, usage, videoUsage);
        if (totalUsd === null) continue;
        return {
            totalUsd,
            source: variant.plugin_name || variant.plugin_key || "task plugin",
        };
    }
    return null;
}

function imageBillingUsage(config: AiConfig, count: number, referenceImageCount: number, layerDecomposition: boolean) {
    const scale = inferMediaScale(config.size);
    const ratio = inferMediaRatio(config.size);
    const dimensions = readMediaDimensions(config.size, scale === "auto" ? "1k" : scale, ratio === "auto" ? "1:1" : ratio);
    const pixels = dimensions.width * dimensions.height;
    // Agent Plan bills by the actual output pixel area. A 2K preset can still
    // fall in the lower tier when its wide aspect ratio stays below 2.61M.
    const aboveTier = pixels === 0 || pixels > 2_610_000;
    // Layer decomposition returns one base image at the requested tier and the
    // remaining layers at 1.5K, which Agent Plan prices in the lower tier.
    const lowerTierImages = layerDecomposition ? count - 1 + (aboveTier ? 0 : 1) : aboveTier ? 0 : count;
    const higherTierImages = layerDecomposition ? (aboveTier ? 1 : 0) : aboveTier ? count : 0;
    return {
        image_count: count,
        n: count,
        images_up_to_1_5k: lowerTierImages,
        images_above_1_5k: higherTierImages,
        input_images: Math.max(0, Math.floor(referenceImageCount)),
        layer_decomposition: layerDecomposition,
    };
}

function pricingExpressions(pricing: ModelPricing) {
    const expressions = [pricing.billing_expr, ...(pricing.billing_plugin_variants || []).map((variant) => variant.billing_expr)].map((expression) => expression?.trim()).filter((expression): expression is string => Boolean(expression));
    return [...new Set(expressions)];
}

function evaluateBillingExpression(expression: string, usage: Record<string, unknown>, videoUsage?: VideoBillingUsage) {
    try {
        const parser = new Parser();
        const requestBody = {
            n: 1,
            seconds: videoUsage?.seconds,
            duration: videoUsage?.seconds,
            resolution: videoUsage?.resolution,
            size: videoUsage?.resolution,
        };
        parser.functions = {
            u: (name) => (Object.hasOwn(usage, String(name)) ? usage[String(name)] : Number.NaN),
            tier: (_name, value) => value,
            fixed: (value) => value,
            param: (path) => readPath(requestBody, String(path)),
            header: () => "",
            has: (source, part) => String(source ?? "").includes(String(part ?? "")),
            min: (a, b) => Math.min(Number(a), Number(b)),
            max: (a, b) => Math.max(Number(a), Number(b)),
            abs: (value) => Math.abs(Number(value)),
            floor: (value) => Math.floor(Number(value)),
            ceil: (value) => Math.ceil(Number(value)),
        };
        const billingExpression = toExprEvalSyntax(expression.split("|||", 1)[0].trim());
        const value = parser.parse(billingExpression, { allowMemberAccess: false }).evaluate();
        return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
    } catch {
        return null;
    }
}

function toExprEvalSyntax(expression: string) {
    return expression
        .replace(/&&/g, " and ")
        .replace(/\|\|/g, " or ")
        .replace(/!(?!=)/g, " not ");
}

function readPath(source: unknown, path: string) {
    let value = source;
    for (const key of path.split(".").filter(Boolean)) {
        if (!value || typeof value !== "object") return null;
        value = (value as Record<string, unknown>)[key];
    }
    return value ?? null;
}
