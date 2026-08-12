#!/usr/bin/env node
// 每週雷達：抓近期熱門電影／影集（TMDB）與新番（AniList），
// 比對 data/ 已收錄的作品，把「還沒收」的列成 Markdown 寫到 radar-report.md。
// 只做提醒，不動任何資料。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TMDB_KEY = process.env.TMDB_API_KEY;
const TOP_N = 8;

// ---------- 已收錄 / 已忽略 ----------
const norm = (s) => (s ?? "").replace(/[\s：:！!？?、，,。.・·’'"“”《》〈〉\-—]/g, "").toLowerCase();
const known = new Set();
for (const type of ["anime", "movie", "drama", "person"]) {
  const dir = path.join(ROOT, "data", type);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith(".json") || f.startsWith("_")) continue;
    const doc = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    known.add(norm(doc.work.title));
    if (doc.work.series) known.add(norm(doc.work.series));
    for (const a of doc.work.aliases ?? []) known.add(norm(a));
  }
}
const ignorePath = path.join(ROOT, "meta/radar-ignore.json");
const ignore = fs.existsSync(ignorePath)
  ? new Set(JSON.parse(fs.readFileSync(ignorePath, "utf8")).titles.map(norm))
  : new Set();

// 已收錄作品的續作／新一季（標題會多出「Ⅲ」「第4期」之類的字尾）也算收錄過，
// 所以用雙向子字串比對，不是精確比對。太短的標題不參與比對以免誤殺。
const matches = (set, t) => {
  const n = norm(t);
  if (!n) return false;
  if (set.has(n)) return true;
  for (const k of set) {
    if (k.length < 4) continue;
    if (n.includes(k) || (n.length >= 4 && k.includes(n))) return true;
  }
  return false;
};
const isNew = (...titles) =>
  titles.filter(Boolean).every((t) => !matches(known, t) && !matches(ignore, t));

const ago = (months) => {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d.toISOString().slice(0, 10);
};

// ---------- TMDB ----------
async function tmdb(kind, params) {
  if (!TMDB_KEY) return [];
  const url = new URL(`https://api.themoviedb.org/3/discover/${kind}`);
  url.searchParams.set("api_key", TMDB_KEY);
  url.searchParams.set("language", "zh-TW");
  url.searchParams.set("sort_by", "popularity.desc");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url);
  if (!res.ok) {
    console.error(`TMDB ${kind} 失敗：${res.status}`);
    return [];
  }
  const { results = [] } = await res.json();
  return results.map((r) => ({
    title: r.title ?? r.name,
    original: r.original_title ?? r.original_name,
    date: r.release_date ?? r.first_air_date ?? "",
    score: r.vote_average,
    url: `https://www.themoviedb.org/${kind}/${r.id}`,
  }));
}

// ---------- AniList ----------
async function anilist() {
  const query = `query {
    Page(page: 1, perPage: 30) {
      media(type: ANIME, sort: TRENDING_DESC, status_in: [RELEASING, FINISHED], format_in: [TV, MOVIE]) {
        id
        averageScore
        startDate { year month }
        title { native romaji english }
      }
    }
  }`;
  const res = await fetch("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) {
    console.error(`AniList 失敗：${res.status}`);
    return [];
  }
  const { data } = await res.json();
  return (data?.Page?.media ?? []).map((m) => ({
    title: m.title.native ?? m.title.romaji,
    original: m.title.romaji,
    english: m.title.english,
    date: m.startDate?.year ? `${m.startDate.year}-${String(m.startDate.month ?? 1).padStart(2, "0")}` : "",
    score: m.averageScore ? m.averageScore / 10 : null,
    url: `https://anilist.co/anime/${m.id}`,
  }));
}

const section = (title, items) => {
  if (!items.length) return `### ${title}\n\n目前沒有新的候選。\n`;
  const rows = items
    .map((i) => `| [${i.title}](${i.url}) | ${i.original ?? ""} | ${i.date} | ${i.score ?? "—"} |`)
    .join("\n");
  return `### ${title}\n\n| 作品 | 原名 | 上映 | 評分 |\n| --- | --- | --- | --- |\n${rows}\n`;
};

const [movies, tv, anime] = await Promise.all([
  tmdb("movie", { "primary_release_date.gte": ago(6), "vote_count.gte": "150" }),
  tmdb("tv", { "first_air_date.gte": ago(12), "vote_count.gte": "50" }),
  anilist(),
]);

const pick = (list) => list.filter((i) => isNew(i.title, i.original, i.english)).slice(0, TOP_N);
const [mNew, tNew, aNew] = [pick(movies), pick(tv), pick(anime)];
const total = mNew.length + tNew.length + aNew.length;

const body = `這些近期熱門作品還沒收進資料庫，看看有沒有想寫的：

${section("電影", mNew)}
${section("影集", tNew)}
${section("動畫", aNew)}
---

- 想加：把作品加進 \`data/<type>/<slug>.json\`，或用 \`產生語錄草稿\` workflow 開草稿 PR。
- 不想再看到某部：把標題加進 \`meta/radar-ignore.json\`。
${TMDB_KEY ? "" : "\n> ⚠️ 沒有設定 `TMDB_API_KEY`，這次只掃了動畫。\n"}
_目前已收錄 ${known.size} 個作品／系列。_
`;

fs.writeFileSync(path.join(ROOT, "radar-report.md"), body);
fs.appendFileSync(process.env.GITHUB_OUTPUT ?? "/dev/null", `count=${total}\n`);
console.log(`候選 ${total} 部（電影 ${mNew.length}／影集 ${tNew.length}／動畫 ${aNew.length}）`);
