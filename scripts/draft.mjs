#!/usr/bin/env node
// 用 Claude 產生某部作品的語錄草稿，寫進 data/<type>/<slug>.json。
// 產出的一律當草稿看待 —— 由 workflow 開 PR，你 review 過再 merge。
//
// 用法：node scripts/draft.mjs --type movie --slug whiplash --work "進擊的鼓手" --count 8
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// ---------- 參數 ----------
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};
const type = arg("type");
const slug = arg("slug");
const work = arg("work");
const year = arg("year");
const count = Number(arg("count", "8"));

if (!type || !slug || !work) {
  console.error("用法：node scripts/draft.mjs --type <anime|movie|drama|person> --slug <slug> --work <作品名> [--year 2014] [--count 8]");
  process.exit(1);
}
if (!["anime", "movie", "drama", "person"].includes(type)) {
  console.error(`type 必須是 anime / movie / drama / person，收到 "${type}"`);
  process.exit(1);
}

// ---------- 既有資料（避免重複） ----------
const target = path.join(ROOT, "data", type, `${slug}.json`);
const existing = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, "utf8")) : null;
const existingIds = new Set((existing?.quotes ?? []).map((q) => q.id));
const existingQuotes = (existing?.quotes ?? []).map((q) => q.adaptedQuote);

const tagNames = JSON.parse(fs.readFileSync(path.join(ROOT, "meta/tags.json"), "utf8")).tags.map((t) => t.name);

// ---------- 輸出 schema ----------
const SCHEMA = {
  type: "object",
  properties: {
    quotes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string", description: "小寫英數與連字號，前綴用作品縮寫，例如 whiplash-fletcher-good-job" },
          speaker: { type: "string", description: "說這句話的角色或真人姓名" },
          adaptedQuote: { type: "string", description: "改寫成能帶回工作／家庭／生活的中文體悟，20-45 字，不要照抄原文直譯" },
          originalQuote: { type: "string", description: "確定查得到的原文台詞；不確定就填空字串，絕對不要編造" },
          theme: { type: "string", description: "自由文字的細膩主題，4-8 字" },
          tags: { type: "array", items: { type: "string", enum: tagNames }, minItems: 1, maxItems: 3 },
          scene: { type: "string", description: "這句話出現的場景與前後脈絡，40-80 字" },
          reflection: { type: "string", description: "這句話能帶回現實生活的體悟，30-60 字" },
          spoiler: { type: "string", description: "會劇透到哪，沒有就填「無」" },
        },
        required: ["id", "speaker", "adaptedQuote", "originalQuote", "theme", "tags", "scene", "reflection", "spoiler"],
        additionalProperties: false,
      },
    },
  },
  required: ["quotes"],
  additionalProperties: false,
};

const TYPE_LABEL = { anime: "動畫", movie: "電影", drama: "影集", person: "真人" };

const prompt = `幫我為《${work}》${year ? `（${year}）` : ""}整理 ${count} 則語錄草稿，類型是${TYPE_LABEL[type]}。

這是一個「每日一句」語錄資料庫。它的價值在於 adaptedQuote 和 reflection 不是把台詞直譯，而是重新咀嚼後、能帶回工作與生活裡的體悟。寫的時候請用這個標準。

規則：
- adaptedQuote 用繁體中文，寫成可以獨立閱讀的一句話，不要出現角色名或劇情專有名詞。
- originalQuote 只填你確定查得到的原文台詞。任何不確定的一律填空字串 —— 寧可留空也不要編造，編造的原文比沒有原文更糟。
- tags 只能從這個清單選 1-3 個：${tagNames.join("、")}
- theme 可以自由發揮，寫得細膩一點，它是文案不是分類。
- reflection 要落在具體的生活情境（工作、家庭、自己），不要寫成空泛的心靈雞湯。
- 每則都要來自不同場景，不要同一段戲拆成好幾則。
${existingQuotes.length ? `\n這些已經收錄過了，請避開相同的句子與場景：\n${existingQuotes.map((q) => `- ${q}`).join("\n")}` : ""}`;

// ---------- 呼叫 Claude ----------
const client = new Anthropic();

console.log(`向 Claude 索取《${work}》的 ${count} 則草稿…`);
const stream = client.messages.stream({
  model: "claude-opus-5",
  max_tokens: 32000,
  thinking: { type: "adaptive" },
  output_config: {
    effort: "high",
    format: { type: "json_schema", schema: SCHEMA },
  },
  messages: [{ role: "user", content: prompt }],
});
const message = await stream.finalMessage();

if (message.stop_reason === "refusal") {
  console.error("Claude 婉拒了這個請求：", message.stop_details?.explanation ?? "(無說明)");
  process.exit(1);
}
if (message.stop_reason === "max_tokens") {
  console.error("輸出被 max_tokens 截斷，請調小 --count 再試。");
  process.exit(1);
}

const text = message.content.find((b) => b.type === "text")?.text;
if (!text) {
  console.error("回應沒有文字內容，無法解析。");
  process.exit(1);
}
const { quotes: drafted } = JSON.parse(text);

// ---------- 整理成 data/ 格式 ----------
const today = new Date().toISOString().slice(0, 10);
const seen = new Set(existingIds);
const quotes = [];
for (const q of drafted) {
  let id = q.id;
  if (seen.has(id)) {
    let n = 2;
    while (seen.has(`${id}-${n}`)) n++;
    id = `${id}-${n}`;
  }
  seen.add(id);
  const originalQuote = (q.originalQuote ?? "").trim();
  quotes.push({
    id,
    speaker: q.speaker,
    speakerRole: type === "person" ? "self" : "character",
    adaptedQuote: q.adaptedQuote,
    originalQuote,
    theme: q.theme,
    tags: q.tags,
    scene: q.scene,
    reflection: q.reflection,
    spoiler: q.spoiler || "無",
    featured: false,
    verified: Boolean(originalQuote), // 沒有原文就是待查證
    sourceUrls: [],
    addedAt: today,
  });
}

const doc = existing
  ? { ...existing, quotes: [...existing.quotes, ...quotes] }
  : {
      work: {
        slug,
        title: work,
        type,
        year: year ? Number(year) : null,
        originalLang: { anime: "ja", drama: "ko", movie: "en", person: "en" }[type],
      },
      quotes,
    };

fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(doc, null, 2) + "\n");

const unverified = quotes.filter((q) => !q.verified).length;
console.log(`已寫入 ${path.relative(ROOT, target)}：新增 ${quotes.length} 則（其中 ${unverified} 則原文待查證）`);
console.log(`用量：input ${message.usage.input_tokens} / output ${message.usage.output_tokens} tokens`);
