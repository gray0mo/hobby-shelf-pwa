#!/usr/bin/env node
/**
 * My Hobby Shelf — 毎朝自動取得スクリプト (Zero-Dependency Node 18+)
 *
 * 1. Gemini API (gemini-3.5-flash-lite / フォールバック: gemini-helium 等、グラウンディングなし) で
 *    「万年筆」「万年筆インク」「名探偵コナン」の注目情報を構造化JSONで取得
 * 2. 各記事・商品ページから og:image / twitter:image を自動抽出して実物写真URLを補完
 * 3. data/shelf-data.json を更新し、履歴ログを追記
 *
 * Usage:
 *   GEMINI_API_KEY=your_key node scripts/fetch-daily.mjs
 *   node scripts/fetch-daily.mjs --dry-run
 */

import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = resolve(__dirname, '..', 'data', 'shelf-data.json');
const IS_DRY_RUN = process.argv.includes('--dry-run');
const API_KEY = process.env.GEMINI_API_KEY || '';
const CUSTOM_TOPICS = process.env.CUSTOM_TOPICS || '';
const DEFAULT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
];
const MODEL_CANDIDATES = [
  ...new Set(
    [process.env.GEMINI_MODEL, ...DEFAULT_MODELS].filter(Boolean)
  ),
];

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    inks: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          shortName: { type: 'STRING' },
          brand: { type: 'STRING' },
          bottleShape: { type: 'STRING', enum: ['oval', 'square', 'mini-square', 'round'] },
          bottleLabel: { type: 'STRING' },
          colorFamily: { type: 'STRING', enum: ['cool', 'pink', 'warm'] },
          swatchColors: { type: 'ARRAY', items: { type: 'STRING' } },
          shimmer: { type: 'BOOLEAN' },
          tags: { type: 'ARRAY', items: { type: 'STRING' } },
          price: { type: 'STRING' },
          summary: { type: 'STRING' },
          imageUrl: { type: 'STRING' },
          sourceUrl: { type: 'STRING' },
        },
        required: [
          'id',
          'name',
          'shortName',
          'brand',
          'bottleShape',
          'bottleLabel',
          'colorFamily',
          'swatchColors',
          'shimmer',
          'tags',
          'summary',
        ],
      },
    },
    pens: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          name: { type: 'STRING' },
          brand: { type: 'STRING' },
          badge: { type: 'STRING' },
          badgeColor: { type: 'STRING' },
          shape: { type: 'STRING', enum: ['straight', 'cigar', 'skeleton'] },
          shapeLabel: { type: 'STRING' },
          bodyColor: { type: 'STRING' },
          stripeColor: { type: 'STRING' },
          accentColor: { type: 'STRING' },
          nibColor: { type: 'STRING' },
          nib: { type: 'STRING' },
          filling: { type: 'STRING' },
          price: { type: 'STRING' },
          summary: { type: 'STRING' },
          imageUrl: { type: 'STRING' },
          sourceUrl: { type: 'STRING' },
        },
        required: [
          'id',
          'name',
          'brand',
          'badge',
          'badgeColor',
          'shape',
          'shapeLabel',
          'bodyColor',
          'stripeColor',
          'accentColor',
          'nibColor',
          'nib',
          'filling',
          'summary',
        ],
      },
    },
    conan: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          category: { type: 'STRING', enum: ['movie', 'collab', 'goods', 'event'] },
          dateLabel: { type: 'STRING' },
          title: { type: 'STRING' },
          summary: { type: 'STRING' },
          imageUrl: { type: 'STRING' },
          sourceUrl: { type: 'STRING' },
        },
        required: ['id', 'category', 'dateLabel', 'title', 'summary'],
      },
    },
  },
  required: ['inks', 'pens', 'conan'],
};

async function loadExistingData() {
  try {
    const raw = await readFile(DATA_PATH, 'utf-8');
    return JSON.parse(raw);
  } catch {
    return { updatedAt: '', inks: [], pens: [], conan: [], logs: [] };
  }
}

function buildPrompt() {
  const todayJst = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const extra = CUSTOM_TOPICS ? `\n追加で優先して探したいキーワード: ${CUSTOM_TOPICS}` : '';

  return `
あなたは日本の万年筆・インク・名探偵コナン専門の情報キュレーターです。
本日（${todayJst}）の季節感やトレンドを踏まえ、「万年筆」「万年筆インク」「名探偵コナン（映画・コラボ・グッズ・イベント）」の注目トピック・名品・定番＆話題アイテムを厳選し、
Androidスマホの「趣味棚アプリ」で美しく表示できる厳密なJSONのみを返してください。
Markdownのコードブロックや前後の説明文は不要です。${extra}

JSONスキーマ:
{
  "inks": [
    {
      "id": "英数字の短いユニークID",
      "name": "インク名（シリーズ名含む）",
      "shortName": "6文字以内の短い見出し",
      "brand": "メーカー名",
      "bottleShape": "oval | square | mini-square | round のいずれか",
      "bottleLabel": "例: 50ml 楕円ガラス瓶",
      "colorFamily": "cool | pink | warm のいずれか",
      "swatchColors": ["#濃いHex", "#標準Hex", "#淡いHex", "#ラメやシーン色Hex(任意)"],
      "shimmer": true または false,
      "tags": ["特徴タグ1", "特徴タグ2"],
      "price": "税込価格（不明なら空文字）",
      "summary": "60文字以内の見やすい要約",
      "imageUrl": "公式画像URL（不明なら空文字）",
      "sourceUrl": "情報元URL"
    }
  ],
  "pens": [
    {
      "id": "英数字の短いユニークID",
      "name": "万年筆の製品名",
      "brand": "メーカー名",
      "badge": "新作 / 限定 / 再入荷 / 話題 のいずれか",
      "badgeColor": "#10b981 または #d97706 または #3b82f6",
      "shape": "straight | cigar | skeleton のいずれか",
      "shapeLabel": "ストレート型 / バランス型 / スケルトン",
      "bodyColor": "#軸の代表Hex",
      "stripeColor": "#軸の濃いHex",
      "accentColor": "#クリップ等の金属Hex",
      "nibColor": "#ペン先Hex",
      "nib": "ペン先素材・字幅",
      "filling": "吸入方式（吸入式 / 両用式など）",
      "price": "税込価格（不明なら空文字）",
      "summary": "70文字以内の見やすい要約",
      "imageUrl": "公式画像URL（不明なら空文字）",
      "sourceUrl": "情報元URL"
    }
  ],
  "conan": [
    {
      "id": "英数字の短いユニークID",
      "category": "movie | collab | goods | event のいずれか",
      "dateLabel": "発売日・締切・開催時期などの短い表記",
      "title": "何の情報か一目でわかる見出し",
      "summary": "70文字以内の要約",
      "imageUrl": "公式画像URL（不明なら空文字）",
      "sourceUrl": "情報元URL"
    }
  ]
}

条件:
- inks は4件、pens は3件、conan は4件（映画・コラボ・グッズ・イベントをバランスよく）返してください。
- すべてのHexカラーは #RRGGBB 形式で正確に出力してください。
- sourceUrl には実在するメーカー公式トップページや公式サイトURL（不明なら空文字）を入れてください。
- 各 summary は50文字以内で簡潔にし、文字列内に生改行や未エスケープのダブルクォートを入れず、末尾カンマのない厳密なJSONで出力してください。
`.trim();
}

function sanitizeJsonText(input) {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        out += ch;
        inString = false;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      if (ch.charCodeAt(0) < 0x20) {
        continue;
      }
      out += ch;
    } else {
      // Skip JS-style comments outside strings
      if (ch === '/' && next === '/') {
        while (i < input.length && input[i] !== '\n') i++;
        continue;
      }
      if (ch === '/' && next === '*') {
        i += 2;
        while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
        i++;
        continue;
      }
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }
  return out;
}

function fixStructuralIssues(input) {
  // Process only outside strings: strip trailing commas & quote unquoted keys
  const tokens = [];
  let inString = false;
  let escaped = false;
  let buf = '';

  const flushOutside = () => {
    if (!buf) return;
    let fixed = buf;
    // Quote unquoted keys like { foo: "bar" } or , foo: "bar"
    fixed = fixed.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
    // Convert single-quoted keys like { 'foo': "bar" }
    fixed = fixed.replace(/([{,]\s*)'([^']+)'(\s*:)/g, '$1"$2"$3');
    tokens.push({ isString: false, text: fixed });
    buf = '';
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      buf += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        tokens.push({ isString: true, text: buf });
        buf = '';
        inString = false;
      }
    } else if (ch === '"') {
      flushOutside();
      inString = true;
      buf = '"';
    } else {
      buf += ch;
    }
  }
  if (buf) {
    if (inString) {
      // Unterminated string at end of truncated response -> close it cleanly
      tokens.push({ isString: true, text: `${buf.replace(/\\+$/, '')}"` });
    } else {
      flushOutside();
    }
  }

  let joined = tokens.map((t) => t.text).join('');

  // Remove trailing commas before } or ] (safe even if nested)
  let prev;
  do {
    prev = joined;
    joined = stripTrailingCommasOutsideStrings(joined);
  } while (joined !== prev);

  return joined;
}

function stripTrailingCommasOutsideStrings(str) {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < str.length && /\s/.test(str[j])) j++;
      if (str[j] === '}' || str[j] === ']') {
        continue; // drop trailing comma
      }
    }
    out += ch;
  }
  return out;
}

function closeOpenBrackets(str) {
  const stack = [];
  let inString = false;
  let escaped = false;

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      stack.push('}');
    } else if (ch === '[') {
      stack.push(']');
    } else if ((ch === '}' || ch === ']') && stack.length && stack[stack.length - 1] === ch) {
      stack.pop();
    }
  }

  let trimmed = str.trimEnd();
  if (inString) {
    trimmed = `${trimmed.replace(/\\+$/, '')}"`;
  }
  // Remove dangling trailing colon/comma/key fragments before closing
  trimmed = trimmed.replace(/,\s*"[^"]*"\s*:\s*$/, '');
  trimmed = trimmed.replace(/,\s*"[^"]*"\s*$/, '');
  trimmed = trimmed.replace(/[,:]\s*$/, '');
  trimmed = stripTrailingCommasOutsideStrings(trimmed);

  // Recompute remaining open brackets after trimming
  const finalStack = [];
  inString = false;
  escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') finalStack.push('}');
    else if (ch === '[') finalStack.push(']');
    else if ((ch === '}' || ch === ']') && finalStack.length && finalStack[finalStack.length - 1] === ch) {
      finalStack.pop();
    }
  }

  return trimmed + finalStack.reverse().join('');
}

function extractJson(text) {
  const cleaned = String(text || '').replace(/^\uFEFF/, '').trim();
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const unfenced = fenced
    ? fenced[1].trim()
    : cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();

  const start = unfenced.indexOf('{');
  if (start === -1) {
    throw new Error('レスポンスからJSONブロックを検出できませんでした');
  }

  const lastBrace = unfenced.lastIndexOf('}');
  const candidates = [];
  if (lastBrace > start) {
    candidates.push(unfenced.slice(start, lastBrace + 1));
  }
  candidates.push(unfenced.slice(start));

  let lastErr = null;
  for (const rawCandidate of candidates) {
    // 1. Direct parse
    try {
      return JSON.parse(rawCandidate);
    } catch (e) {
      lastErr = e;
    }

    // 2. Sanitize strings + fix trailing commas/unquoted keys
    const repaired = fixStructuralIssues(sanitizeJsonText(rawCandidate));
    try {
      return JSON.parse(repaired);
    } catch (e) {
      lastErr = e;
    }

    // 3. Truncation recovery (close open strings & brackets)
    const closed = closeOpenBrackets(repaired);
    try {
      return JSON.parse(closed);
    } catch (e) {
      lastErr = e;
    }

    // 4. Progressive rollback to last complete object/array item
    let cut = repaired.length;
    for (let attempt = 0; attempt < 25 && cut > 1; attempt++) {
      const prevEnd = Math.max(repaired.lastIndexOf('}', cut - 1), repaired.lastIndexOf(']', cut - 1));
      if (prevEnd <= 0) break;
      const sliced = closeOpenBrackets(repaired.slice(0, prevEnd + 1));
      try {
        const parsed = JSON.parse(sliced);
        if (parsed && typeof parsed === 'object') {
          console.warn('extractJson: 途中切れJSONを部分修復して復元しました');
          return parsed;
        }
      } catch {
        // continue rolling back
      }
      cut = prevEnd;
    }
  }

  throw lastErr || new Error('JSONの解析に失敗しました');
}

async function fetchOgImage(pageUrl) {
  if (!pageUrl || !/^https?:\/\//i.test(pageUrl)) return '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(pageUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; HobbyShelfBot/1.0)',
        'Accept': 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
    });
    if (!res.ok) return '';
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/html')) return '';

    const html = (await res.text()).slice(0, 60000);
    const patterns = [
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i,
      /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i,
      /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image["']/i,
    ];
    for (const re of patterns) {
      const m = html.match(re);
      if (m?.[1]) {
        return new URL(m[1], pageUrl).toString();
      }
    }
    return '';
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

async function enrichImages(items) {
  const today = new Date().toISOString().slice(0, 10);
  return Promise.all(
    items.map(async (item) => {
      const copy = { ...item, addedDate: item.addedDate || today };
      if (!copy.imageUrl && copy.sourceUrl) {
        const og = await fetchOgImage(copy.sourceUrl);
        if (og) copy.imageUrl = og;
      }
      return copy;
    })
  );
}

async function requestGeminiModel(model, prompt, useSchema) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(API_KEY)}`;
  const generationConfig = {
    temperature: 0.5,
    maxOutputTokens: 8192,
    responseMimeType: 'application/json',
  };
  if (useSchema) {
    generationConfig.responseSchema = RESPONSE_SCHEMA;
  }

  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig,
    }),
  });
}

async function callGeminiWithFallback(prompt) {
  let lastError = null;

  for (const model of MODEL_CANDIDATES) {
    console.log(`Fetching daily hobby digest via ${model} (structured JSON, no grounding)...`);

    let res = await requestGeminiModel(model, prompt, true);

    // If a model rejects responseSchema with 400, retry once without responseSchema
    if (res.status === 400) {
      const schemaErr = await res.text();
      console.warn(`Model ${model} returned 400 with responseSchema (${schemaErr.slice(0, 180)}) -> retrying without responseSchema...`);
      res = await requestGeminiModel(model, prompt, false);
    }

    if (!res.ok) {
      const errBody = await res.text();
      const errMsg = `Gemini API Error on ${model} (${res.status}): ${errBody.slice(0, 300)}`;
      lastError = new Error(errMsg);
      if (res.status === 429 || res.status === 404 || res.status >= 500) {
        console.warn(`${errMsg} -> trying next fallback model...`);
        continue;
      }
      throw lastError;
    }

    const json = await res.json();
    const candidate = json?.candidates?.[0];
    const finishReason = candidate?.finishReason || 'UNKNOWN';
    const parts = candidate?.content?.parts || [];
    const rawText = parts
      .filter((p) => !p.thought && typeof p.text === 'string')
      .map((p) => p.text)
      .join('\n');

    console.log(`Response from ${model}: finishReason=${finishReason}, chars=${rawText.length}`);

    try {
      const parsed = extractJson(rawText);
      return { parsed, usedModel: model };
    } catch (parseErr) {
      lastError = parseErr;
      console.warn(
        `Failed to parse JSON from ${model} (${parseErr.message}). Tail snippet: ${rawText.slice(-160)} -> trying next fallback model...`
      );
    }
  }

  throw lastError || new Error('利用可能なGeminiモデルで有効なJSONを取得できませんでした');
}

async function main() {
  const existing = await loadExistingData();

  if (IS_DRY_RUN) {
    console.log('[dry-run] data/shelf-data.json loaded successfully.');
    console.log(
      `[dry-run] current counts -> inks: ${existing.inks.length}, pens: ${existing.pens.length}, conan: ${existing.conan.length}`
    );
    console.log('[dry-run] model candidates:', MODEL_CANDIDATES.join(', '));
    console.log('[dry-run] prompt length:', buildPrompt().length);
    return;
  }

  if (!API_KEY) {
    console.error('ERROR: 環境変数 GEMINI_API_KEY が設定されていません。');
    process.exit(1);
  }

  const { parsed, usedModel } = await callGeminiWithFallback(buildPrompt());

  const [inks, pens, conan] = await Promise.all([
    enrichImages(Array.isArray(parsed.inks) && parsed.inks.length ? parsed.inks : existing.inks),
    enrichImages(Array.isArray(parsed.pens) && parsed.pens.length ? parsed.pens : existing.pens),
    enrichImages(Array.isArray(parsed.conan) && parsed.conan.length ? parsed.conan : existing.conan),
  ]);

  const now = new Date().toISOString();
  const nextData = {
    updatedAt: now,
    source: `github-actions-${usedModel}`,
    inks,
    pens,
    conan,
    logs: [
      {
        at: now,
        summary: `毎朝自動更新 [${usedModel}]（インク${inks.length}・万年筆${pens.length}・コナン${conan.length}）`,
      },
      ...(existing.logs || []).slice(0, 19),
    ],
  };

  await writeFile(DATA_PATH, `${JSON.stringify(nextData, null, 2)}\n`, 'utf-8');
  console.log(`Updated ${DATA_PATH} via ${usedModel} -> inks:${inks.length}, pens:${pens.length}, conan:${conan.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
