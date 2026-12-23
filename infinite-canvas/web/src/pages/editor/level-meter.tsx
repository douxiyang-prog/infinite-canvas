import { cn } from "@/lib/utils";

export type MeterLevel = { db: number; peak: number; clipped: boolean };

export function LevelMeter({ level }: { level: MeterLevel }) {
    const segments = Array.from({ length: 14 }, (_, index) => index);
    const normalized = Math.max(0, Math.min(1, (level.db + 60) / 60));
    const lit = Math.round(normalized * segments.length);
    const peak = Math.max(-1, Math.round(Math.max(0, Math.min(1, (level.peak + 60) / 60)) * segments.length) - 1);

    return (
        <div className="editor-level-meter" title={level.clipped ? "Clipping" : `${Math.round(level.db)} dB`}>
            <span className={cn("editor-level-clip", level.clipped && "is-clipped")} />
            {segments.map((index) => {
                const value = segments.length - index - 1;
                const active = value < lit || value === peak;
                return <span key={index} className={cn("editor-level-segment", active && (value >= 12 ? "is-red" : value >= 9 ? "is-yellow" : "is-green"))} />;
            })}
        </div>
    );
}
