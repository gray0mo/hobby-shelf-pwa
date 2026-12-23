#!/usr/bin/env node
/**
 * My Hobby Shelf — 厳格モード更新スクリプト (Zero-Dependency Node 18+)
 *
 * 架空情報（未確認商品・コラボ・推測URL・根拠のない価格/日付/開催情報）の混入を防ぐ厳格モード:
 * 1. data/allowlist.json で許可された名称・ブランド・ドメインのみを通過させる
 * 2. Gemini には新規アイテムの創作を禁止し、allowlist または検証済み入力テキストの要約・整形のみを行わせる
 * 3. 出力JSONを厳密にバリデーションし、許可外URLは空文字化、許可外アイテムは除外、
 *    検証エラーまたは3カテゴリ合計0件の場合は data/shelf-data.json を上書きせず exit(1) で終了する
 *
 * Usage:
 *   GEMINI_API_KEY=your_key node scripts/fetch-daily.mjs
 *   GEMINI_API_KEY=your_key VERIFIED_INPUT_FILE=verified.txt node scripts/fetch-daily.mjs
 *   GEMINI_API_KEY=your_key VERIFIED_INPUT_TEXT="..." node scripts/fetch-daily.mjs
 *   node scripts/fetch-daily.mjs --dry-run
 */

import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_PATH = resolve(__dirname, '..', 'data', 'shelf-data.json');
const ALLOWLIST_PATH = resolve(__dirname, '..', 'data', 'allowlist.json');
const IS_DRY_RUN = process.argv.includes('--dry-run');
const API_KEY = process.env.GEMINI_API_KEY || '';
const DEFAULT_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
];
const MODEL_CANDIDATES = [
  ...new Set([process.env.GEMINI_MODEL, ...DEFAULT_MODELS].filter(Boolean)),
];

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const BOTTLE_SHAPES = new Set(['oval', 'square', 'mini-square', 'round']);
const COLOR_FAMILIES = new Set(['cool', 'pink', 'warm']);
const PEN_SHAPES = new Set(['straight', 'cigar', 'skeleton']);
const CONAN_CATEGORIES = new Set(['movie', 'collab', 'goods', 'event']);
const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|svg)(?:$|[?#])/i;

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
          'price',
          'summary',
          'imageUrl',
          'sourceUrl',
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
          'price',
          'summary',
          'imageUrl',
          'sourceUrl',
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
        required: ['id', 'category', 'dateLabel', 'title', 'summary', 'imageUrl', 'sourceUrl'],
      },
    },
  },
  required: ['inks', 'pens', 'conan'],
};

function getCliInputPath() {
  const idx = process.argv.indexOf('--input');
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return process.env.VERIFIED_INPUT_FILE || '';
}

function normalizeText(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

async function loadJsonFile(filePath, requiredLabel) {
  try {
    const raw = await readFile(filePath, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    if (requiredLabel) {
      throw new Error(`${requiredLabel} (${filePath}) の読み込みに失敗しました: ${err.message}`);
    }
    return null;
  }
}

function validateAllowlistSchema(allowlist) {
  if (!allowlist || typeof allowlist !== 'object') {
    throw new Error('data/allowlist.json が不正なJSONオブジェクトです');
  }
  for (const cat of ['inks', 'pens', 'conan']) {
    const section = allowlist[cat];
    if (!section || typeof section !== 'object') {
      throw new Error(`allowlist.${cat} が見つかりません`);
    }
    for (const key of ['allowedBrands', 'allowedNames', 'allowedDomains']) {
      if (!Array.isArray(section[key])) {
        throw new Error(`allowlist.${cat}.${key} は配列である必要があります`);
      }
    }
  }
}

async function loadVerifiedInput(allowlist) {
  const filePath = getCliInputPath();
  if (filePath) {
    const absPath = resolve(process.cwd(), filePath);
    const text = (await readFile(absPath, 'utf-8')).trim();
    if (!text) {
      throw new Error(`検証済み入力ファイルが空です: ${absPath}`);
    }
    return {
      mode: 'verified-file',
      sourceLabel: filePath,
      inputText: text,
      rawVerifiedUrls: extractUrlsFromText(text),
    };
  }

  const envText = (process.env.VERIFIED_INPUT_TEXT || '').trim();
  if (envText) {
    return {
      mode: 'verified-env',
      sourceLabel: 'VERIFIED_INPUT_TEXT',
      inputText: envText,
      rawVerifiedUrls: extractUrlsFromText(envText),
    };
  }

  const baselinePayload = {
    inks: allowlist.inks.verifiedItems || [],
    pens: allowlist.pens.verifiedItems || [],
    conan: allowlist.conan.verifiedItems || [],
  };
  const serialized = JSON.stringify(baselinePayload, null, 2);
  return {
    mode: 'allowlist-baseline',
    sourceLabel: 'data/allowlist.json',
    inputText: serialized,
    rawVerifiedUrls: extractUrlsFromText(serialized),
  };
}

function extractUrlsFromText(text) {
  const matches = String(text || '').match(/https?:\/\/[^\s"'<>)\]]+/gi) || [];
  return [...new Set(matches.map((u) => u.replace(/[.,;]+$/, '')))];
}

function buildStrictPrompt(allowlist, verifiedInput) {
  const allowlistSummary = {
    inks: {
      allowedNames: allowlist.inks.allowedNames,
      allowedBrands: allowlist.inks.allowedBrands,
      allowedDomains: allowlist.inks.allowedDomains,
      verifiedUrls: allowlist.inks.verifiedUrls || [],
    },
    pens: {
      allowedNames: allowlist.pens.allowedNames,
      allowedBrands: allowlist.pens.allowedBrands,
      allowedDomains: allowlist.pens.allowedDomains,
      verifiedUrls: allowlist.pens.verifiedUrls || [],
    },
    conan: {
      allowedNames: allowlist.conan.allowedNames,
      allowedBrands: allowlist.conan.allowedBrands,
      allowedDomains: allowlist.conan.allowedDomains,
      verifiedUrls: allowlist.conan.verifiedUrls || [],
    },
  };

  return `
あなたは厳格なデータ整形アシスタントです。
以下の「検証済み入力ソース」と「許可リスト（allowlist）」に含まれる情報**のみ**を要約・整形して厳密なJSONで出力してください。

【絶対遵守ルール（厳格モード）】
1. 新規アイテム・未記載の商品名・未記載のコラボ企画・未記載のイベントを**一切創作しないこと**。
2. 許可リストの allowedNames / allowedBrands に一致するアイテムのみ出力すること（一致しないものは出力しない）。
3. 検証済み入力ソースに明記されていない価格（price）・日付や開催時期（dateLabel）・開催ステータス（予約受付中・開催中・限定など）を**推測で書かないこと**。明記がない場合は必ず空文字 "" にすること。
4. sourceUrl / imageUrl は検証済み入力ソースまたは許可リストの verifiedUrls に明記されたURLのみを使用し、推測URLや存在しない画像パスは絶対に作らないこと（不明なら必ず ""）。
5. 各 summary は50文字以内で、検証済み入力ソースの事実のみを簡潔に要約すること。生改行・未エスケープ引用符・末尾カンマを入れないこと。

【許可リスト】
${JSON.stringify(allowlistSummary, null, 2)}

【検証済み入力ソース（${verifiedInput.sourceLabel}）】
${verifiedInput.inputText}
`.trim();
}

// ============================================================================
// STRICT VALIDATION ENGINE
// ============================================================================
function isDomainAllowed(urlStr, allowedDomains) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    return allowedDomains.some((d) => {
      const dom = String(d).toLowerCase().trim();
      return dom && (host === dom || host.endsWith(`.${dom}`));
    });
  } catch {
    return false;
  }
}

function isUrlVerified(urlStr, allowedDomains, verifiedUrlSet) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  const trimmed = urlStr.trim();
  if (!isDomainAllowed(trimmed, allowedDomains)) return false;
  const normalized = trimmed.replace(/\/+$/, '');
  for (const vu of verifiedUrlSet) {
    if (vu.replace(/\/+$/, '') === normalized) {
      return true;
    }
  }
  return false;
}

function isLikelyImageUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.pathname === '/' || u.pathname === '') return false;
    return IMAGE_EXT_RE.test(u.pathname) || /image|img|ogp|photo|media/i.test(u.pathname);
  } catch {
    return false;
  }
}

function sanitizeStrictUrl(urlStr, allowedDomains, verifiedUrlSet, { requireImagePath = false } = {}) {
  if (!urlStr || typeof urlStr !== 'string') return '';
  const trimmed = urlStr.trim();
  if (!trimmed) return '';
  if (!isDomainAllowed(trimmed, allowedDomains)) return '';
  if (!isUrlVerified(trimmed, allowedDomains, verifiedUrlSet)) return '';
  if (requireImagePath && !isLikelyImageUrl(trimmed)) return '';
  return trimmed;
}

function hasGroundedPrice(priceStr, normalizedCorpus) {
  const trimmed = String(priceStr || '').trim();
  if (!trimmed) return true;
  const digits = trimmed.normalize('NFKC').replace(/[^\d]/g, '');
  if (!digits) return false;
  // Require the numeric figure to appear verbatim (with or without commas) in the verified corpus
  const withCommas = Number(digits).toLocaleString('en-US');
  return normalizedCorpus.includes(digits) || normalizedCorpus.includes(withCommas.toLowerCase());
}

function hasGroundedDateLabel(dateLabel, normalizedCorpus) {
  const norm = normalizeText(dateLabel);
  if (!norm) return true;
  return normalizedCorpus.includes(norm);
}

function findUngroundedClaims(text, normalizedCorpus) {
  const raw = String(text || '').normalize('NFKC');
  const violations = [];
  const patterns = [
    /\d[\d,]*\s*円/g,
    /[¥￥]\s*\d[\d,]*/g,
    /202\d年(?:\d{1,2}月(?:\d{1,2}日)?)?/g,
    /\d{1,2}月\d{1,2}日/g,
    /(?:予約受付中|好評予約受付中|好評発売中|期間限定|完全受注生産|受注締切|全国巡回|開催中|再入荷|GW公開|春休み開催)/g,
  ];

  for (const re of patterns) {
    const matches = raw.match(re) || [];
    for (const m of matches) {
      const token = normalizeText(m);
      if (token && !normalizedCorpus.includes(token)) {
        violations.push(m);
      }
    }
  }
  return [...new Set(violations)];
}

function sanitizeHexColor(value, fallback, errors, fieldPath) {
  const v = String(value || '').trim();
  if (HEX_COLOR_RE.test(v)) return v;
  errors.push(`${fieldPath}: 不正なHexカラー "${v}"`);
  return fallback;
}

function buildVerifiedUrlSet(categoryAllowlist, inputUrls) {
  const urls = new Set();
  for (const u of categoryAllowlist.verifiedUrls || []) urls.add(String(u).trim());
  for (const item of categoryAllowlist.verifiedItems || []) {
    if (item.sourceUrl) urls.add(String(item.sourceUrl).trim());
    if (item.imageUrl) urls.add(String(item.imageUrl).trim());
  }
  for (const u of inputUrls || []) urls.add(String(u).trim());
  return urls;
}

function validateStrictOutput(parsed, allowlist, verifiedInput) {
  const errors = [];
  const excluded = [];
  const warnings = [];

  if (!parsed || typeof parsed !== 'object') {
    return {
      valid: false,
      errors: ['出力JSONがオブジェクトではありません'],
      excluded,
      warnings,
      data: { inks: [], pens: [], conan: [] },
    };
  }

  for (const cat of ['inks', 'pens', 'conan']) {
    if (!Array.isArray(parsed[cat])) {
      errors.push(`出力JSONの ${cat} が配列ではありません`);
    }
  }
  if (errors.length > 0) {
    return { valid: false, errors, excluded, warnings, data: { inks: [], pens: [], conan: [] } };
  }

  const normalizedCorpus = normalizeText(
    `${verifiedInput.inputText}\n${JSON.stringify({
      inks: allowlist.inks.verifiedItems || [],
      pens: allowlist.pens.verifiedItems || [],
      conan: allowlist.conan.verifiedItems || [],
    })}`
  );
  const today = new Date().toISOString().slice(0, 10);

  // ---- Validate INKS ----
  const inkNames = new Set(allowlist.inks.allowedNames.map(normalizeText));
  const inkBrands = new Set(allowlist.inks.allowedBrands.map(normalizeText));
  const inkUrlSet = buildVerifiedUrlSet(allowlist.inks, verifiedInput.rawVerifiedUrls);
  const validInks = [];

  for (const [idx, item] of parsed.inks.entries()) {
    if (!item || typeof item !== 'object') {
      errors.push(`inks[${idx}]: アイテムがオブジェクトではありません`);
      continue;
    }
    const normName = normalizeText(item.name);
    const normBrand = normalizeText(item.brand);
    if (!inkNames.has(normName) || !inkBrands.has(normBrand)) {
      excluded.push(`inks: "${item.name || ''}" (${item.brand || ''}) は allowlist 未登録のため除外`);
      continue;
    }
    if (!BOTTLE_SHAPES.has(item.bottleShape)) {
      errors.push(`inks[${idx}] (${item.name}): 不正な bottleShape "${item.bottleShape}"`);
      continue;
    }
    if (!COLOR_FAMILIES.has(item.colorFamily)) {
      errors.push(`inks[${idx}] (${item.name}): 不正な colorFamily "${item.colorFamily}"`);
      continue;
    }
    if (!Array.isArray(item.swatchColors) || item.swatchColors.length < 2) {
      errors.push(`inks[${idx}] (${item.name}): swatchColors は2色以上のHex配列が必要です`);
      continue;
    }
    const swatchColors = item.swatchColors.map((c, ci) =>
      sanitizeHexColor(c, '#1e4e68', errors, `inks[${idx}].swatchColors[${ci}]`)
    );

    const claims = findUngroundedClaims(`${item.summary || ''} ${(item.tags || []).join(' ')}`, normalizedCorpus);
    if (claims.length > 0) {
      errors.push(`inks[${idx}] (${item.name}): 根拠のない価格/日付/開催表記を検出 [${claims.join(', ')}]`);
      continue;
    }

    const cleanPrice = hasGroundedPrice(item.price, normalizedCorpus) ? String(item.price || '').trim() : '';
    if (item.price && !cleanPrice) {
      warnings.push(`inks[${idx}] (${item.name}): 根拠のない価格 "${item.price}" を空文字にしました`);
    }

    const cleanSourceUrl = sanitizeStrictUrl(item.sourceUrl, allowlist.inks.allowedDomains, inkUrlSet);
    if (item.sourceUrl && !cleanSourceUrl) {
      warnings.push(`inks[${idx}] (${item.name}): 許可外/未検証の sourceUrl を空文字にしました`);
    }
    const cleanImageUrl = sanitizeStrictUrl(item.imageUrl, allowlist.inks.allowedDomains, inkUrlSet, {
      requireImagePath: true,
    });
    if (item.imageUrl && !cleanImageUrl) {
      warnings.push(`inks[${idx}] (${item.name}): 許可外/未検証の imageUrl を空文字にしました`);
    }

    validInks.push({
      id: String(item.id || `ink-${idx + 1}`).trim(),
      name: String(item.name).trim(),
      shortName: String(item.shortName || item.name).trim().slice(0, 10),
      brand: String(item.brand).trim(),
      bottleShape: item.bottleShape,
      bottleLabel: String(item.bottleLabel || '').trim(),
      colorFamily: item.colorFamily,
      swatchColors,
      shimmer: Boolean(item.shimmer),
      tags: Array.isArray(item.tags) ? item.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 4) : [],
      price: cleanPrice,
      summary: String(item.summary || '').trim(),
      imageUrl: cleanImageUrl,
      sourceUrl: cleanSourceUrl,
      addedDate: item.addedDate || today,
    });
  }

  // ---- Validate PENS ----
  const penNames = new Set(allowlist.pens.allowedNames.map(normalizeText));
  const penBrands = new Set(allowlist.pens.allowedBrands.map(normalizeText));
  const penUrlSet = buildVerifiedUrlSet(allowlist.pens, verifiedInput.rawVerifiedUrls);
  const validPens = [];

  for (const [idx, item] of parsed.pens.entries()) {
    if (!item || typeof item !== 'object') {
      errors.push(`pens[${idx}]: アイテムがオブジェクトではありません`);
      continue;
    }
    const normName = normalizeText(item.name);
    const normBrand = normalizeText(item.brand);
    if (!penNames.has(normName) || !penBrands.has(normBrand)) {
      excluded.push(`pens: "${item.name || ''}" (${item.brand || ''}) は allowlist 未登録のため除外`);
      continue;
    }
    if (!PEN_SHAPES.has(item.shape)) {
      errors.push(`pens[${idx}] (${item.name}): 不正な shape "${item.shape}"`);
      continue;
    }

    const badgeColor = sanitizeHexColor(item.badgeColor, '#3b82f6', errors, `pens[${idx}].badgeColor`);
    const bodyColor = sanitizeHexColor(item.bodyColor, '#1e293b', errors, `pens[${idx}].bodyColor`);
    const stripeColor = sanitizeHexColor(item.stripeColor, '#0f172a', errors, `pens[${idx}].stripeColor`);
    const accentColor = sanitizeHexColor(item.accentColor, '#eab308', errors, `pens[${idx}].accentColor`);
    const nibColor = sanitizeHexColor(item.nibColor, '#facc15', errors, `pens[${idx}].nibColor`);

    const claims = findUngroundedClaims(`${item.badge || ''} ${item.summary || ''}`, normalizedCorpus);
    if (claims.length > 0) {
      errors.push(`pens[${idx}] (${item.name}): 根拠のない価格/日付/開催表記を検出 [${claims.join(', ')}]`);
      continue;
    }

    const cleanPrice = hasGroundedPrice(item.price, normalizedCorpus) ? String(item.price || '').trim() : '';
    if (item.price && !cleanPrice) {
      warnings.push(`pens[${idx}] (${item.name}): 根拠のない価格 "${item.price}" を空文字にしました`);
    }

    const cleanSourceUrl = sanitizeStrictUrl(item.sourceUrl, allowlist.pens.allowedDomains, penUrlSet);
    if (item.sourceUrl && !cleanSourceUrl) {
      warnings.push(`pens[${idx}] (${item.name}): 許可外/未検証の sourceUrl を空文字にしました`);
    }
    const cleanImageUrl = sanitizeStrictUrl(item.imageUrl, allowlist.pens.allowedDomains, penUrlSet, {
      requireImagePath: true,
    });
    if (item.imageUrl && !cleanImageUrl) {
      warnings.push(`pens[${idx}] (${item.name}): 許可外/未検証の imageUrl を空文字にしました`);
    }

    validPens.push({
      id: String(item.id || `pen-${idx + 1}`).trim(),
      name: String(item.name).trim(),
      brand: String(item.brand).trim(),
      badge: String(item.badge || '定番').trim(),
      badgeColor,
      shape: item.shape,
      shapeLabel: String(item.shapeLabel || '').trim(),
      bodyColor,
      stripeColor,
      accentColor,
      nibColor,
      nib: String(item.nib || '').trim(),
      filling: String(item.filling || '').trim(),
      price: cleanPrice,
      summary: String(item.summary || '').trim(),
      imageUrl: cleanImageUrl,
      sourceUrl: cleanSourceUrl,
      addedDate: item.addedDate || today,
    });
  }

  // ---- Validate CONAN ----
  const conanNames = new Set(allowlist.conan.allowedNames.map(normalizeText));
  const conanBrands = new Set(allowlist.conan.allowedBrands.map(normalizeText));
  const conanUrlSet = buildVerifiedUrlSet(allowlist.conan, verifiedInput.rawVerifiedUrls);
  const validConan = [];

  for (const [idx, item] of parsed.conan.entries()) {
    if (!item || typeof item !== 'object') {
      errors.push(`conan[${idx}]: アイテムがオブジェクトではありません`);
      continue;
    }
    const normTitle = normalizeText(item.title);
    if (!conanNames.has(normTitle)) {
      excluded.push(`conan: "${item.title || ''}" は allowlist 未登録のため除外`);
      continue;
    }
    if (item.brand && !conanBrands.has(normalizeText(item.brand))) {
      excluded.push(`conan: "${item.title || ''}" (brand: ${item.brand}) は allowlist 未登録のため除外`);
      continue;
    }
    if (!CONAN_CATEGORIES.has(item.category)) {
      errors.push(`conan[${idx}] (${item.title}): 不正な category "${item.category}"`);
      continue;
    }

    const claims = findUngroundedClaims(`${item.title || ''} ${item.summary || ''}`, normalizedCorpus);
    if (claims.length > 0) {
      errors.push(`conan[${idx}] (${item.title}): 根拠のない価格/日付/開催表記を検出 [${claims.join(', ')}]`);
      continue;
    }

    const cleanDateLabel = hasGroundedDateLabel(item.dateLabel, normalizedCorpus)
      ? String(item.dateLabel || '').trim()
      : '';
    if (item.dateLabel && !cleanDateLabel) {
      warnings.push(`conan[${idx}] (${item.title}): 根拠のない日付/開催表記 "${item.dateLabel}" を空文字にしました`);
    }

    const cleanSourceUrl = sanitizeStrictUrl(item.sourceUrl, allowlist.conan.allowedDomains, conanUrlSet);
    if (item.sourceUrl && !cleanSourceUrl) {
      warnings.push(`conan[${idx}] (${item.title}): 許可外/未検証の sourceUrl を空文字にしました`);
    }
    const cleanImageUrl = sanitizeStrictUrl(item.imageUrl, allowlist.conan.allowedDomains, conanUrlSet, {
      requireImagePath: true,
    });
    if (item.imageUrl && !cleanImageUrl) {
      warnings.push(`conan[${idx}] (${item.title}): 許可外/未検証の imageUrl を空文字にしました`);
    }

    validConan.push({
      id: String(item.id || `conan-${idx + 1}`).trim(),
      category: item.category,
      dateLabel: cleanDateLabel,
      title: String(item.title).trim(),
      summary: String(item.summary || '').trim(),
      imageUrl: cleanImageUrl,
      sourceUrl: cleanSourceUrl,
      addedDate: item.addedDate || today,
    });
  }

  const totalValid = validInks.length + validPens.length + validConan.length;
  if (totalValid === 0) {
    errors.push('厳格バリデーション後の有効アイテムが3カテゴリ合計で0件になりました');
  }

  return {
    valid: errors.length === 0 && totalValid > 0,
    errors,
    excluded,
    warnings,
    data: { inks: validInks, pens: validPens, conan: validConan },
  };
}

// ============================================================================
// RESILIENT JSON EXTRACTION & REPAIR
// ============================================================================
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
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { out += '\\r'; continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      if (ch.charCodeAt(0) < 0x20) continue;
      out += ch;
    } else {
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
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out;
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
      if (str[j] === '}' || str[j] === ']') continue;
    }
    out += ch;
  }
  return out;
}

function fixStructuralIssues(input) {
  const tokens = [];
  let inString = false;
  let escaped = false;
  let buf = '';

  const flushOutside = () => {
    if (!buf) return;
    let fixed = buf;
    fixed = fixed.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
    fixed = fixed.replace(/([{,]\s*)'([^']+)'(\s*:)/g, '$1"$2"$3');
    tokens.push({ isString: false, text: fixed });
    buf = '';
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inString) {
      buf += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') {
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
    if (inString) tokens.push({ isString: true, text: `${buf.replace(/\\+$/, '')}"` });
    else flushOutside();
  }

  let joined = tokens.map((t) => t.text).join('');
  let prev;
  do {
    prev = joined;
    joined = stripTrailingCommasOutsideStrings(joined);
  } while (joined !== prev);

  return joined;
}

function closeOpenBrackets(str) {
  let trimmed = str.trimEnd();
  let inString = false;
  let escaped = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
    }
  }
  if (inString) trimmed = `${trimmed.replace(/\\+$/, '')}"`;

  trimmed = trimmed.replace(/,\s*"[^"]*"\s*:\s*$/, '');
  trimmed = trimmed.replace(/,\s*"[^"]*"\s*$/, '');
  trimmed = trimmed.replace(/[,:]\s*$/, '');
  trimmed = stripTrailingCommasOutsideStrings(trimmed);

  const stack = [];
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
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if ((ch === '}' || ch === ']') && stack.length && stack[stack.length - 1] === ch) stack.pop();
  }

  return trimmed + stack.reverse().join('');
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
  if (lastBrace > start) candidates.push(unfenced.slice(start, lastBrace + 1));
  if (lastBrace + 1 < unfenced.length) candidates.push(unfenced.slice(start));

  let lastErr = null;
  for (const rawCandidate of candidates) {
    try { return JSON.parse(rawCandidate); } catch (e) { lastErr = e; }

    const repaired = fixStructuralIssues(sanitizeJsonText(rawCandidate));
    try { return JSON.parse(repaired); } catch (e) { lastErr = e; }

    const closed = closeOpenBrackets(repaired);
    try { return JSON.parse(closed); } catch (e) { lastErr = e; }

    let cut = repaired.length;
    for (let attempt = 0; attempt < 25 && cut > 1; attempt++) {
      const prevEnd = Math.max(repaired.lastIndexOf('}', cut - 1), repaired.lastIndexOf(']', cut - 1));
      if (prevEnd <= 0) break;
      try {
        const parsed = JSON.parse(closeOpenBrackets(repaired.slice(0, prevEnd + 1)));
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

// ============================================================================
// GEMINI API CLIENT (STRICT MODE + MODEL FALLBACK)
// ============================================================================
async function requestGeminiModel(model, prompt, useSchema) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(API_KEY)}`;
  const generationConfig = {
    temperature: 0.1,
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
    console.log(`Formatting verified input via ${model} (strict mode, no grounding)...`);

    let res = await requestGeminiModel(model, prompt, true);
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

// ============================================================================
// MAIN
// ============================================================================
async function main() {
  const allowlist = await loadJsonFile(ALLOWLIST_PATH, 'data/allowlist.json');
  validateAllowlistSchema(allowlist);

  const existing = (await loadJsonFile(DATA_PATH, null)) || {
    updatedAt: '',
    inks: [],
    pens: [],
    conan: [],
    logs: [],
  };
  const verifiedInput = await loadVerifiedInput(allowlist);

  if (IS_DRY_RUN) {
    console.log('[dry-run] allowlist loaded & schema valid.');
    console.log(`[dry-run] verified input mode: ${verifiedInput.mode} (${verifiedInput.sourceLabel})`);
    const check = validateStrictOutput(existing, allowlist, verifiedInput);
    for (const w of check.warnings) console.warn('[dry-run][WARN]', w);
    for (const ex of check.excluded) console.warn('[dry-run][EXCLUDED]', ex);
    if (!check.valid) {
      for (const e of check.errors) console.error('[dry-run][ERROR]', e);
      process.exit(1);
    }
    console.log(
      `[dry-run] existing shelf-data.json passed strict validation -> inks:${check.data.inks.length}, pens:${check.data.pens.length}, conan:${check.data.conan.length}`
    );
    return;
  }

  if (!API_KEY) {
    console.error('ERROR: 環境変数 GEMINI_API_KEY が設定されていません。');
    process.exit(1);
  }

  const prompt = buildStrictPrompt(allowlist, verifiedInput);
  const { parsed, usedModel } = await callGeminiWithFallback(prompt);
  const validation = validateStrictOutput(parsed, allowlist, verifiedInput);

  for (const w of validation.warnings) console.warn('[WARN]', w);
  for (const ex of validation.excluded) console.warn('[EXCLUDED]', ex);

  if (!validation.valid) {
    console.error('STRICT VALIDATION FAILED — data/shelf-data.json は上書きされません:');
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  const { inks, pens, conan } = validation.data;
  const now = new Date().toISOString();
  const nextData = {
    updatedAt: now,
    source: `strict-${usedModel}-${verifiedInput.mode}`,
    inks,
    pens,
    conan,
    logs: [
      {
        at: now,
        summary: `厳格モード更新 [${usedModel} / ${verifiedInput.sourceLabel}]（インク${inks.length}・万年筆${pens.length}・コナン${conan.length}）`,
      },
      ...(existing.logs || []).slice(0, 19),
    ],
  };

  await writeFile(DATA_PATH, `${JSON.stringify(nextData, null, 2)}\n`, 'utf-8');
  console.log(
    `Updated ${DATA_PATH} (strict mode via ${usedModel}) -> inks:${inks.length}, pens:${pens.length}, conan:${conan.length}`
  );
}

main().catch((err) => {
  console.error('ERROR (data/shelf-data.json unchanged):', err.message || err);
  process.exit(1);
});
