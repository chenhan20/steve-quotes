#!/usr/bin/env node
// 讀 data/**/*.json -> 驗證 -> 產出 dist/ 與 CATALOG.md
// 用法：node scripts/build.mjs          驗證並寫檔
//       node scripts/build.mjs --check  只驗證，不寫檔
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_ONLY = process.argv.includes("--check");
const TYPES = ["anime", "movie", "drama", "person"];
const TYPE_LABEL = { anime: "動畫", movie: "電影", drama: "影集", person: "真人" };

const read = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const write = (rel, obj) => {
  const p = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2) + "\n");
};

const errors = [];
const fail = (file, msg) => errors.push(`${file}: ${msg}`);

// ---------- 標籤白名單 ----------
const tagMeta = read(path.join(ROOT, "meta/tags.json")).tags;
const tagSlug = new Map(tagMeta.map((t) => [t.name, t.slug]));

// ---------- 載入 data/ ----------
const files = [];
for (const type of TYPES) {
  const dir = path.join(ROOT, "data", type);
  if (!fs.existsSync(dir)) continue;
  for (const name of fs.readdirSync(dir).sort()) {
    // 底線開頭的檔案是範本，不進 build
    if (!name.endsWith(".json") || name.startsWith("_")) continue;
    files.push({ type, slug: name.replace(/\.json$/, ""), rel: `data/${type}/${name}` });
  }
}

const REQUIRED = ["id", "speaker", "adaptedQuote", "theme", "tags", "scene", "reflection"];
const seenIds = new Map();
const seenOriginals = new Map();
const works = [];
const quotes = [];

for (const f of files) {
  let doc;
  try {
    doc = read(path.join(ROOT, f.rel));
  } catch (e) {
    fail(f.rel, `JSON 解析失敗 — ${e.message}`);
    continue;
  }
  const w = doc.work;
  if (!w || typeof w !== "object") { fail(f.rel, "缺少 work 區塊"); continue; }
  if (w.slug !== f.slug) fail(f.rel, `work.slug "${w.slug}" 與檔名 "${f.slug}" 不符`);
  if (w.type !== f.type) fail(f.rel, `work.type "${w.type}" 與資料夾 "${f.type}" 不符`);
  if (!w.title) fail(f.rel, "work.title 不可空白");
  if (!Array.isArray(doc.quotes) || doc.quotes.length === 0) { fail(f.rel, "quotes 為空"); continue; }

  works.push({
    slug: w.slug, title: w.title, type: w.type,
    aliases: w.aliases ?? [], series: w.series ?? null, year: w.year ?? null,
    originalLang: w.originalLang ?? null, count: doc.quotes.length,
  });

  for (const q of doc.quotes) {
    const where = `${f.rel} [${q.id ?? "無 id"}]`;
    for (const k of REQUIRED) {
      if (q[k] === undefined || q[k] === null || (typeof q[k] === "string" && !q[k].trim())) {
        fail(where, `缺少必填欄位 ${k}`);
      }
    }
    if (q.id) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(q.id)) fail(where, "id 只能用小寫英數與連字號");
      if (seenIds.has(q.id)) fail(where, `id 與 ${seenIds.get(q.id)} 重複`);
      else seenIds.set(q.id, where);
    }
    if (Array.isArray(q.tags)) {
      if (q.tags.length < 1 || q.tags.length > 3) fail(where, `tags 需 1-3 個，目前 ${q.tags.length} 個`);
      for (const t of q.tags) if (!tagSlug.has(t)) fail(where, `標籤 "${t}" 不在 meta/tags.json 白名單`);
    }
    if (q.addedAt && !/^\d{4}-\d{2}-\d{2}$/.test(q.addedAt)) fail(where, `addedAt "${q.addedAt}" 需為 YYYY-MM-DD`);
    if (q.verified === false && q.originalQuote) fail(where, "verified:false 時 originalQuote 應留空");
    if (q.verified !== false && !q.originalQuote) fail(where, "有原文才算 verified，否則請設 verified:false");

    // 同一作品內原文重複偵測
    if (q.originalQuote) {
      const key = `${w.slug}::${q.originalQuote.replace(/\s+/g, "").toLowerCase()}`;
      if (seenOriginals.has(key)) fail(where, `原文與 ${seenOriginals.get(key)} 重複`);
      else seenOriginals.set(key, q.id);
    }

    quotes.push({
      id: q.id,
      type: w.type,
      work: w.title,
      workSlug: w.slug,
      series: w.series ?? null,
      year: w.year ?? null,
      speaker: q.speaker,
      speakerRole: q.speakerRole ?? "character",
      adaptedQuote: q.adaptedQuote,
      originalQuote: q.originalQuote ?? "",
      originalLang: w.originalLang ?? null,
      theme: q.theme,
      tags: q.tags,
      tagSlugs: (q.tags ?? []).map((t) => tagSlug.get(t)).filter(Boolean),
      source: q.source ?? `《${w.title}》`,
      scene: q.scene,
      reflection: q.reflection,
      spoiler: q.spoiler ?? "無",
      featured: Boolean(q.featured),
      verified: q.verified !== false,
      sourceUrls: q.sourceUrls ?? [],
      addedAt: q.addedAt ?? null,
    });
  }
}

if (errors.length) {
  console.error(`\n驗證失敗，共 ${errors.length} 個問題：\n`);
  for (const e of errors) console.error("  ✗ " + e);
  process.exit(1);
}
console.log(`驗證通過：${works.length} 個作品、${quotes.length} 則語錄`);
if (CHECK_ONLY) process.exit(0);

// updatedAt 取自資料本身，避免每次 build 都產生無意義 diff
const updatedAt = quotes.map((q) => q.addedAt).filter(Boolean).sort().pop() ?? null;
const envelope = (extra) => ({ updatedAt, ...extra });

// ---------- dist ----------
write("dist/all.json", envelope({ count: quotes.length, quotes }));
for (const type of TYPES) {
  const sub = quotes.filter((q) => q.type === type);
  write(`dist/${type}.json`, envelope({ type, count: sub.length, quotes: sub }));
}
write("dist/featured.json", envelope({
  count: quotes.filter((q) => q.featured).length,
  quotes: quotes.filter((q) => q.featured),
}));
for (const t of tagMeta) {
  const sub = quotes.filter((q) => q.tags.includes(t.name));
  write(`dist/tags/${t.slug}.json`, envelope({ tag: t.name, slug: t.slug, count: sub.length, quotes: sub }));
}
// 只要作品清單的消費端（做選單、做「收錄了哪些片」頁面）抓這支就好，不用下載全部語錄
write("dist/works.json", envelope({
  count: works.length,
  byType: Object.fromEntries(TYPES.map((t) => [t, works.filter((w) => w.type === t).length])),
  works,
}));

write("dist/index.json", envelope({
  stats: {
    total: quotes.length,
    verified: quotes.filter((q) => q.verified).length,
    unverified: quotes.filter((q) => !q.verified).length,
    byType: Object.fromEntries(TYPES.map((t) => [t, quotes.filter((q) => q.type === t).length])),
  },
  tags: tagMeta.map((t) => ({
    ...t, count: quotes.filter((q) => q.tags.includes(t.name)).length,
  })),
  works: works.sort((a, b) => a.type.localeCompare(b.type) || b.count - a.count),
}));

// ---------- CATALOG.md：在 GitHub 上直接看「收錄了哪些作品」 ----------
const catalog = [
  "# 收錄清單",
  "",
  `> 由 \`node scripts/build.mjs\` 自動產生，請勿手改。共 ${works.length} 個作品、${quotes.length} 則語錄。`,
  "",
  "| 類型 | 作品數 | 語錄數 |",
  "| --- | ---: | ---: |",
  ...TYPES.map((t) =>
    `| ${TYPE_LABEL[t]} | ${works.filter((w) => w.type === t).length} | ${quotes.filter((q) => q.type === t).length} |`),
  `| **合計** | **${works.length}** | **${quotes.length}** |`,
  "",
];
for (const type of TYPES) {
  const sub = works.filter((w) => w.type === type).sort((a, b) => b.count - a.count || a.slug.localeCompare(b.slug));
  catalog.push(`## ${TYPE_LABEL[type]}（${sub.length}）`, "");
  if (!sub.length) {
    catalog.push("_還沒有收錄，歡迎新增。_", "");
    continue;
  }
  catalog.push("| 作品 | 年份 | 系列 | 語錄 | 待查證 | 檔案 |", "| --- | ---: | --- | ---: | ---: | --- |");
  for (const w of sub) {
    const mine = quotes.filter((q) => q.workSlug === w.slug);
    const un = mine.filter((q) => !q.verified).length;
    catalog.push(
      `| ${w.title} | ${w.year ?? "—"} | ${w.series ?? "—"} | ${w.count} | ${un || "—"} | ` +
      `[\`${w.slug}.json\`](data/${type}/${w.slug}.json) |`);
  }
  catalog.push("");
}
catalog.push("## 標籤分佈", "", "| 標籤 | 語錄數 |", "| --- | ---: |");
for (const t of tagMeta) {
  catalog.push(`| ${t.name} | ${quotes.filter((q) => q.tags.includes(t.name)).length} |`);
}
fs.writeFileSync(path.join(ROOT, "CATALOG.md"), catalog.join("\n") + "\n");

console.log(`已寫出 dist/（${TYPES.length + tagMeta.length + 4} 檔）與 CATALOG.md，updatedAt=${updatedAt}`);
for (const type of TYPES) {
  console.log(`  ${TYPE_LABEL[type]}: ${quotes.filter((q) => q.type === type).length} 則`);
}
