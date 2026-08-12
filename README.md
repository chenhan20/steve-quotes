# steve-quotes

個人名言資料庫。動畫、電影、影集、真人的經典台詞，重新咀嚼成能帶回工作、家庭與自己生活裡的體悟。

- **[收錄清單 CATALOG.md](CATALOG.md)** — 目前有哪些作品
- **[demo 頁 `index.html`](index.html)** — 全部語錄 + 下拉篩選

---

## 給其他專案用（直接抓 JSON）

改用 jsDelivr，比 `raw.githubusercontent.com` 快也不卡 rate limit：

```
https://cdn.jsdelivr.net/gh/<你的帳號>/steve-quotes@main/dist/all.json
```

| 檔案 | 內容 |
| --- | --- |
| `dist/all.json` | 全部語錄 |
| `dist/anime.json`／`movie.json`／`drama.json`／`person.json` | 依類型 |
| `dist/tags/<slug>.json` | 依標籤（slug 見 `meta/tags.json`） |
| `dist/featured.json` | 只有 `featured: true` |
| `dist/works.json` | 只有作品清單（做選單用，不含語錄） |
| `dist/index.json` | 統計 + 標籤 + 作品清單 |

每則語錄的欄位：

```jsonc
{
  "id": "is-brand-love",
  "type": "movie",              // anime | movie | drama | person
  "work": "星際效應",
  "workSlug": "interstellar",
  "series": "克里斯多福・諾蘭", // 可能是 null
  "year": 2014,
  "speaker": "布蘭德博士",
  "speakerRole": "character",   // character | self（真人講自己的話）
  "adaptedQuote": "愛不是一種虛無的情感…",
  "originalQuote": "Love is the one thing…",  // verified:false 時為空字串
  "originalLang": "en",
  "theme": "愛的超驗價值",       // 自由文字，當文案用
  "tags": ["愛與陪伴"],          // 白名單，1-3 個，這是分類主力
  "tagSlugs": ["love"],
  "source": "《星際效應》",
  "scene": "在選擇下一個探索星球時…",
  "reflection": "邏輯可以幫你做日常決策…",
  "spoiler": "無",
  "featured": false,
  "verified": true,             // 原文台詞查證過沒
  "sourceUrls": [],
  "addedAt": "2026-07-24"
}
```

**每日一句**不需要另外的端點，用日期當 seed 在前端算就好，同一天全世界拿到同一句：

```js
const { quotes } = await (await fetch(URL)).json();
const seed = [...new Date().toISOString().slice(0, 10)].reduce((a, c) => a * 31 + c.charCodeAt(0), 7);
const daily = quotes[seed % quotes.length];
```

---

## 目錄結構

```
data/              ← 唯一的資料來源，你和 skill 編輯這裡
  anime/  movie/  drama/  person/
    <slug>.json    ← 一個作品一個檔
meta/
  tags.json        ← 標籤白名單，不在清單裡的標籤會被 validate 擋下
  radar-ignore.json← 不想再被雷達提醒的作品
scripts/
  build.mjs        ← 驗證 + 產出 dist/ 與 CATALOG.md
  radar.mjs        ← 掃 TMDB / AniList 找還沒收錄的新作
  draft.mjs        ← 用 Claude 產草稿
dist/              ← build 產生並 commit，別包專案抓這裡（勿手改）
index.html         ← demo 頁
```

`data/person/_template.json` 是真人語錄的範本，底線開頭的檔案不會進 build。

## 新增語錄

1. 編 `data/<type>/<slug>.json`（新作品就開新檔，`work.slug` 要跟檔名一致）
2. `npm run build` — 驗證 + 重建 `dist/`
3. push。GitHub Action 會再驗一次並自動 commit 產出

驗證擋這些：id 重複或格式錯、標籤不在白名單、必填欄位空白、`work.slug`／`work.type` 跟檔案路徑不符、同一作品內原文重複、`verified` 與 `originalQuote` 不一致。

## GitHub Actions

| workflow | 觸發 | 做什麼 |
| --- | --- | --- |
| `驗證與建置` | push 到 `data/`、`meta/` | 驗證 → 重建 `dist/` + `CATALOG.md` → 自動 commit。PR 只驗證不寫檔 |
| `每週新片雷達` | 每週一 09:00 | 打 TMDB + AniList，把還沒收錄的熱門新作開成一個 Issue（固定同一個，不洗版） |
| `產生語錄草稿` | 手動 dispatch | 輸入作品名 → Claude 產草稿 → 開 PR 等你 review |

需要的 secrets：

- `TMDB_API_KEY` — 雷達要掃電影／影集才需要（免費申請）。沒設就只掃動畫。
- `ANTHROPIC_API_KEY` — 草稿 workflow 用。

> 刻意**不做**「每天自動抓名言寫進資料庫」。這包的價值在 `adaptedQuote` 和 `reflection` 是自己咀嚼寫的，爬蟲抓的罐頭語錄會稀釋整包。Action 只負責把關和提醒，內容還是自己寫。

## 本機

```bash
npm ci               # 依 package-lock.json 安裝鎖定版本
npm run build          # 驗證 + 產出
npm run check          # 只驗證
npm run radar          # 看看有什麼新片沒收
npm run draft -- --type movie --slug whiplash --work "進擊的鼓手" --count 8
npx serve .            # 開 demo 頁（直接開 file:// 會抓不到 dist/）
```
