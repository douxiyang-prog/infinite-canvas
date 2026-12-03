import { expect, test } from "bun:test";

import { sortChannelsByUsage, type CreditUsage } from "../src/services/api/new-api-credit";
import type { ModelChannel } from "../src/stores/use-config-store";

function channel(id: string): ModelChannel {
    return { id, name: id, baseUrl: "https://example.com", apiKey: "sk-test", apiFormat: "openai", models: [] };
}

function usage(remaining: number, unlimited = false): CreditUsage {
    return { used: 0, total: remaining, displayType: "CNY", unlimited };
}

test("sorts visible channels by remaining balance with unlimited first and failures last", () => {
    const channels = [channel("video"), channel("agent-plan"), channel("unlimited"), channel("missing"), channel("gemini")];
    const sorted = sortChannelsByUsage(channels, {
        video: usage(10),
        "agent-plan": usage(100),
        unlimited: usage(0, true),
        missing: null,
        gemini: usage(20),
    });

    expect(sorted.map((item) => item.id)).toEqual(["unlimited", "agent-plan", "gemini", "video", "missing"]);
});
