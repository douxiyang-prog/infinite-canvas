import { cn } from "@/lib/utils";
import type { MeterLevel } from "./level-meter";

type MasterMeterProps = {
    levels: [MeterLevel, MeterLevel];
};

export function MasterMeter({ levels }: MasterMeterProps) {
    return (
        <div className="editor-master-meter" aria-label="Master audio meter">
            <div className="editor-master-meter-scale">
                <span>0</span>
                <span>-6</span>
                <span>-12</span>
                <span>-24</span>
                <span>-48</span>
            </div>
            <MeterColumn level={levels[0]} />
            <MeterColumn level={levels[1]} />
            <div className="editor-master-meter-labels">
                <span>L</span>
                <span>R</span>
            </div>
        </div>
    );
}

function MeterColumn({ level }: { level: MeterLevel }) {
    const segments = Array.from({ length: 24 }, (_, index) => index);
    const normalized = Math.max(0, Math.min(1, (level.db + 60) / 60));
    const lit = Math.round(normalized * segments.length);
    const peak = Math.max(-1, Math.round(Math.max(0, Math.min(1, (level.peak + 60) / 60)) * segments.length) - 1);

    return (
        <div className="editor-master-meter-column">
            <span className={cn("editor-master-clip", level.clipped && "is-clipped")} />
            {segments.map((index) => {
                const value = segments.length - index - 1;
                const active = value < lit || value === peak;
                return <span key={index} className={cn("editor-master-segment", active && (value >= 22 ? "is-red" : value >= 16 ? "is-yellow" : "is-green"))} />;
            })}
        </div>
    );
}
