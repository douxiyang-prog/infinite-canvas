// Scan hardcoded Chinese in infinite-canvas UI code.
// Usage: node scan-hardcoded.mjs [--all] [web-src-dir]
// By default CGTW and the lens-combo demo page are excluded (project agreement: CGTW stays Chinese).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const includeAll = args.includes("--all");
const rootArg = args.find((arg) => !arg.startsWith("--"));
const root = path.resolve(rootArg || path.join(scriptDir, "../../../../infinite-canvas/web/src"));

const files = [];
function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            if (["i18n", "node_modules", "dist"].includes(entry.name)) continue;
            walk(full);
        } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
            files.push(full);
        }
    }
}
walk(root);

const categories = { attributes: [], messages: [], jsx: [], data: [], other: [] };
let skipped = 0;

for (const file of files) {
    const rel = path.relative(root, file);
    if (!includeAll && (/(^|[\\/])cgtw([\\/]|$)/i.test(rel) || rel.includes("lens-combo-demo"))) {
        skipped += 1;
        continue;
    }
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
        if (!/\p{Script=Han}/u.test(line)) return;
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*") || trimmed.startsWith("{/*")) return;
        if (/console\.(log|warn|error|debug|info)/.test(line)) return;
        const row = { rel, line: i + 1, text: trimmed };
        if (/(title|aria-label|placeholder|label|alt|description|okText|cancelText)\s*=/.test(trimmed)) categories.attributes.push(row);
        else if (/(message|notification)\.(success|error|warning|info|open)|confirm\(|alert\(/.test(trimmed)) categories.messages.push(row);
        else if (/<[A-Za-z]/.test(trimmed) || /^\{\s*["'`]/.test(trimmed)) categories.jsx.push(row);
        else if (/["'`][^"'`]*[一-鿿]/.test(trimmed) && /[:=]\s*["'`]/.test(trimmed) && !/t\(/.test(trimmed)) categories.data.push(row);
        else categories.other.push(row);
    });
}

const total = Object.values(categories).reduce((sum, list) => sum + list.length, 0);
console.log(`source dir: ${root}`);
console.log(`excluded: ${skipped} CGTW/demo file(s)${includeAll ? " (--all ignores exclusions)" : ""}`);
console.log(`hardcoded Chinese lines: ${total}\n`);

for (const [name, list] of Object.entries(categories)) {
    console.log(`########## ${name} (${list.length}) ##########`);
    for (const row of list) console.log(`${row.rel}:${row.line}: ${row.text.slice(0, 240)}`);
    console.log("");
}
