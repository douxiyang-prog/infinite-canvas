export const CLIP_COLORS = [
    {
        id: "blue",
        labelKey: "editor.colors.blue",
        swatch: "bg-sky-400",
        clipClass: "border-sky-300 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200",
    },
    {
        id: "teal",
        labelKey: "editor.colors.teal",
        swatch: "bg-teal-400",
        clipClass: "border-teal-300 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200",
    },
    {
        id: "green",
        labelKey: "editor.colors.green",
        swatch: "bg-emerald-400",
        clipClass: "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200",
    },
    {
        id: "amber",
        labelKey: "editor.colors.amber",
        swatch: "bg-amber-400",
        clipClass: "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200",
    },
    {
        id: "rose",
        labelKey: "editor.colors.rose",
        swatch: "bg-rose-400",
        clipClass: "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/60 dark:text-rose-200",
    },
    {
        id: "violet",
        labelKey: "editor.colors.violet",
        swatch: "bg-violet-400",
        clipClass: "border-violet-300 bg-violet-50 text-violet-700 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-200",
    },
    {
        id: "pink",
        labelKey: "editor.colors.pink",
        swatch: "bg-pink-400",
        clipClass: "border-pink-300 bg-pink-50 text-pink-700 dark:border-pink-800 dark:bg-pink-950/60 dark:text-pink-200",
    },
    {
        id: "slate",
        labelKey: "editor.colors.slate",
        swatch: "bg-slate-400",
        clipClass: "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900/60 dark:text-slate-200",
    },
] as const;

export function clipColorClass(color?: string) {
    return CLIP_COLORS.find((entry) => entry.id === color)?.clipClass;
}
