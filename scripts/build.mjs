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
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const TYPE_NAME = { string: "字串", number: "數字", boolean: "布林值", object: "物件", undefined: "未提供" };
const typeName = (value) => {
  if (value === null) return "null";
  if (Array.isArray(value)) return "陣列";
  return TYPE_NAME[typeof value] ?? typeof value;
};
const reportErrors = () => {
  console.error(`\n驗證失敗，共 ${errors.length} 個問題：\n`);
  for (const e of errors) console.error("  ✗ " + e);
  process.exit(1);
};
const requireString = (obj, key, where) => {
  const value = obj[key];
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
    fail(where, `缺少必填欄位 ${key}`);
    return false;
  }
  if (typeof value !== "string") {
    fail(where, `${key} 型別錯誤：預期字串，收到${typeName(value)}`);
    return false;
  }
  return true;
};
const optionalType = (obj, key, expected, where) => {
  const value = obj[key];
  if (value === undefined || value === null) return true;
  const valid = expected === "array" ? Array.isArray(value) : typeof value === expected;
  const expectedName = expected === "array" ? "陣列" : TYPE_NAME[expected];
  if (!valid) fail(where, `${key} 型別錯誤：預期${expectedName}，收到${typeName(value)}`);
  return valid;
};

// ---------- 標籤白名單 ----------
const tagFile = "meta/tags.json";
let tagMeta = [];
try {
  const tagDoc = read(path.join(ROOT, tagFile));
  if (!isObject(tagDoc)) {
    fail(tagFile, `根節點型別錯誤：預期物件，收到${typeName(tagDoc)}`);
  } else if (!Array.isArray(tagDoc.tags)) {
    fail(tagFile, `tags 型別錯誤：預期陣列，收到${typeName(tagDoc.tags)}`);
  } else {
    tagMeta = tagDoc.tags;
    for (const [i, tag] of tagMeta.entries()) {
      const where = `${tagFile} [tags.${i}]`;
      if (!isObject(tag)) {
        fail(where, `型別錯誤：預期物件，收到${typeName(tag)}`);
        continue;
      }
      requireString(tag, "name", where);
      requireString(tag, "slug", where);
    }
  }
} catch (e) {
  fail(tagFile, `JSON 解析失敗 — ${e.message}`);
}
if (errors.length) reportErrors();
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

const REQUIRED_STRINGS = ["id", "speaker", "adaptedQuote", "theme", "scene", "reflection"];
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
  if (!isObject(doc)) {
    fail(f.rel, `根節點型別錯誤：預期物件，收到${typeName(doc)}`);
    continue;
  }
  const w = doc.work;
  if (!isObject(w)) {
    fail(f.rel, w === undefined || w === null ? "缺少 work 區塊" : `work 型別錯誤：預期物件，收到${typeName(w)}`);
    continue;
  }
  const slugIsString = requireString(w, "slug", `${f.rel} [work]`);
  const typeIsString = requireString(w, "type", `${f.rel} [work]`);
  requireString(w, "title", `${f.rel} [work]`);
  optionalType(w, "aliases", "array", `${f.rel} [work]`);
  optionalType(w, "series", "string", `${f.rel} [work]`);
  optionalType(w, "year", "number", `${f.rel} [work]`);
  optionalType(w, "originalLang", "string", `${f.rel} [work]`);
  if (Array.isArray(w.aliases)) {
    for (const [i, alias] of w.aliases.entries()) {
      if (typeof alias !== "string") fail(`${f.rel} [work]`, `aliases.${i} 型別錯誤：預期字串，收到${typeName(alias)}`);
    }
  }
  if (slugIsString && w.slug !== f.slug) fail(f.rel, `work.slug "${w.slug}" 與檔名 "${f.slug}" 不符`);
  if (typeIsString && w.type !== f.type) fail(f.rel, `work.type "${w.type}" 與資料夾 "${f.type}" 不符`);
  if (!Array.isArray(doc.quotes)) {
    fail(f.rel, `quotes 型別錯誤：預期陣列，收到${typeName(doc.quotes)}`);
    continue;
  }
  if (doc.quotes.length === 0) { fail(f.rel, "quotes 為空"); continue; }

  works.push({
    slug: w.slug, title: w.title, type: w.type,
    aliases: w.aliases ?? [], series: w.series ?? null, year: w.year ?? null,
    originalLang: w.originalLang ?? null, count: doc.quotes.length,
  });

  for (const q of doc.quotes) {
    if (!isObject(q)) {
      fail(f.rel, `quotes 項目型別錯誤：預期物件，收到${typeName(q)}`);
      continue;
    }
    const where = `${f.rel} [${q.id ?? "無 id"}]`;
    for (const k of REQUIRED_STRINGS) requireString(q, k, where);
    if (!Array.isArray(q.tags)) {
      if (q.tags === undefined || q.tags === null) fail(where, "缺少必填欄位 tags");
      else fail(where, `tags 型別錯誤：預期陣列，收到${typeName(q.tags)}`);
    }
    optionalType(q, "originalQuote", "string", where);
    optionalType(q, "speakerRole", "string", where);
    optionalType(q, "source", "string", where);
    optionalType(q, "spoiler", "string", where);
    optionalType(q, "featured", "boolean", where);
    optionalType(q, "verified", "boolean", where);
    optionalType(q, "sourceUrls", "array", where);
    optionalType(q, "addedAt", "string", where);
    if (Array.isArray(q.sourceUrls)) {
      for (const [i, url] of q.sourceUrls.entries()) {
        if (typeof url !== "string") fail(where, `sourceUrls.${i} 型別錯誤：預期字串，收到${typeName(url)}`);
      }
    }
    if (typeof q.id === "string" && q.id) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(q.id)) fail(where, "id 只能用小寫英數與連字號");
      if (seenIds.has(q.id)) fail(where, `id 與 ${seenIds.get(q.id)} 重複`);
      else seenIds.set(q.id, where);
    }
    if (Array.isArray(q.tags)) {
      if (q.tags.length < 1 || q.tags.length > 3) fail(where, `tags 需 1-3 個，目前 ${q.tags.length} 個`);
      for (const [i, t] of q.tags.entries()) {
        if (typeof t !== "string") fail(where, `tags.${i} 型別錯誤：預期字串，收到${typeName(t)}`);
        else if (!tagSlug.has(t)) fail(where, `標籤 "${t}" 不在 meta/tags.json 白名單`);
      }
    }
    if (typeof q.addedAt === "string" && q.addedAt && !/^\d{4}-\d{2}-\d{2}$/.test(q.addedAt)) fail(where, `addedAt "${q.addedAt}" 需為 YYYY-MM-DD`);
    if ((q.verified === undefined || typeof q.verified === "boolean") && (q.originalQuote === undefined || typeof q.originalQuote === "string")) {
      if (q.verified === false && q.originalQuote) fail(where, "verified:false 時 originalQuote 應留空");
      if (q.verified !== false && !q.originalQuote) fail(where, "有原文才算 verified，否則請設 verified:false");
    }

    // 同一作品內原文重複偵測
    if (typeof q.originalQuote === "string" && q.originalQuote) {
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
      speaker: typeof q.speaker === "string" ? q.speaker : "",
      speakerRole: typeof q.speakerRole === "string" ? q.speakerRole : "character",
      adaptedQuote: typeof q.adaptedQuote === "string" ? q.adaptedQuote : "",
      originalQuote: typeof q.originalQuote === "string" ? q.originalQuote : "",
      originalLang: typeof w.originalLang === "string" ? w.originalLang : null,
      theme: typeof q.theme === "string" ? q.theme : "",
      tags: Array.isArray(q.tags) ? q.tags.filter((t) => typeof t === "string") : [],
      tagSlugs: Array.isArray(q.tags) ? q.tags.filter((t) => typeof t === "string").map((t) => tagSlug.get(t)).filter(Boolean) : [],
      source: typeof q.source === "string" ? q.source : `《${w.title}》`,
      scene: typeof q.scene === "string" ? q.scene : "",
      reflection: typeof q.reflection === "string" ? q.reflection : "",
      spoiler: typeof q.spoiler === "string" ? q.spoiler : "無",
      featured: Boolean(q.featured),
      verified: q.verified !== false,
      sourceUrls: Array.isArray(q.sourceUrls) ? q.sourceUrls.filter((url) => typeof url === "string") : [],
      addedAt: typeof q.addedAt === "string" ? q.addedAt : null,
    });
  }
}

if (errors.length) reportErrors();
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
