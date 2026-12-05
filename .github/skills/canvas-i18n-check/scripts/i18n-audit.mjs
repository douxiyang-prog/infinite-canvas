// Audit i18n key coverage for infinite-canvas.
// Usage: node i18n-audit.mjs [web-src-dir]
// Requires Node 22.6+ (TypeScript type stripping) to import the locale files directly.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] || path.join(scriptDir, "../../../../infinite-canvas/web/src"));

const zh = (await import(pathToFileURL(path.join(root, "i18n/locales/zh-CN.ts")).href)).default;
const en = (await import(pathToFileURL(path.join(root, "i18n/locales/en-US.ts")).href)).default;

function flatten(obj, prefix = "", out = new Map()) {
    for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
        else out.set(key, v);
    }
    return out;
}

const zhKeys = flatten(zh);
const enKeys = flatten(en);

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

const used = new Map();
const dynamic = [];
const stringArg = /(?:\bi18n\.t|\bt)\(\s*(["'])((?:(?!\1).)*)\1/g;
const dynamicArg = /(?:\bi18n\.t|\bt)\(\s*`([^`]*)`/g;

for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    if (!/useTranslation|i18n\.t\(/.test(text)) continue;
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;
        let m;
        stringArg.lastIndex = 0;
        while ((m = stringArg.exec(line))) {
            const key = m[2];
            if (!key || key.includes("{{")) continue;
            if (!used.has(key)) used.set(key, []);
            used.get(key).push({ file: path.relative(root, file), line: i + 1 });
        }
        dynamicArg.lastIndex = 0;
        while ((m = dynamicArg.exec(line))) {
            if (m[1].includes("${")) dynamic.push({ file: path.relative(root, file), line: i + 1, expr: m[1] });
        }
    });
}

const missingZh = [];
const missingEn = [];
for (const [key, places] of used) {
    if (!zhKeys.has(key)) missingZh.push({ key, places });
    if (!enKeys.has(key)) missingEn.push({ key, places });
}
const onlyZh = [...zhKeys.keys()].filter((k) => !enKeys.has(k));
const onlyEn = [...enKeys.keys()].filter((k) => !zhKeys.has(k));

console.log(`source dir: ${root}`);
console.log(`source files scanned: ${files.length}`);
console.log(`used t() literal keys: ${used.size}`);
console.log(`zh keys: ${zhKeys.size}, en keys: ${enKeys.size}`);

console.log(`\n=== used but MISSING in zh (${missingZh.length}) ===`);
for (const { key, places } of missingZh) console.log(`${key}  <- ${places[0].file}:${places[0].line}`);

console.log(`\n=== used but MISSING in en (${missingEn.length}) ===`);
for (const { key, places } of missingEn) console.log(`${key}  <- ${places[0].file}:${places[0].line}`);

console.log(`\n=== only in zh, missing in en (${onlyZh.length}) ===`);
for (const key of onlyZh) console.log(key);

console.log(`\n=== only in en, missing in zh (${onlyEn.length}) ===`);
for (const key of onlyEn) console.log(key);

console.log(`\n=== dynamic template keys (${dynamic.length}) ===`);
for (const d of dynamic) console.log(`${d.expr}  <- ${d.file}:${d.line}`);

const failed = missingZh.length || missingEn.length || onlyZh.length || onlyEn.length;
process.exit(failed ? 1 : 0);
