/* ==========================================================================
   My Hobby Shelf — Core PWA Logic
   - Pattern B-2 Ink Swatchbook + Conan Color-Banded Visual Cards
   - Pattern B-1 Horizontal Fountain Pen Tray with Expandable Specs
   - Real Photo Attachment (Android Gallery auto-resize & URL) + SVG Fallbacks
   - Live Gemini API Refresh (gemini-3.5-flash-lite + fallback, no grounding)
   ========================================================================== */

const STORAGE_KEYS = {
  OVERRIDES: 'hobbyShelf.overrides.v1', // { photos: {id: dataUrl/url}, favorites: [id], customItems: {inks:[], pens:[], conan:[]} }
  LIVE_DATA: 'hobbyShelf.liveData.v1',  // Cached latest Gemini API fetch
  SETTINGS: 'hobbyShelf.settings.v1',   // { apiKey, customTopics, theme }
};

const state = {
  baseData: { updatedAt: '', inks: [], pens: [], conan: [], logs: [] },
  overrides: { photos: {}, favorites: [], customItems: { inks: [], pens: [], conan: [] } },
  settings: { apiKey: '', customTopics: '', theme: 'auto' },
  activeTab: 'ink',
  inkFilter: 'all',
  penFilter: 'all',
  conanFilter: 'all',
  favOnly: false,
  expandedPens: new Set(),
  photoModalTarget: null, // { type, id, name, query }
};

// ============================================================================
// INITIALIZATION
// ============================================================================
async function init() {
  loadLocalState();
  applyTheme(state.settings.theme);
  bindEvents();
  registerServiceWorker();
  await loadShelfData();
  renderAll();
}

function loadLocalState() {
  try {
    const ov = JSON.parse(localStorage.getItem(STORAGE_KEYS.OVERRIDES) || 'null');
    if (ov) {
      state.overrides = {
        photos: ov.photos || {},
        favorites: Array.isArray(ov.favorites) ? ov.favorites : [],
        customItems: ov.customItems || { inks: [], pens: [], conan: [] },
      };
    }
    const st = JSON.parse(localStorage.getItem(STORAGE_KEYS.SETTINGS) || 'null');
    if (st) state.settings = { ...state.settings, ...st };
  } catch {
    // ignore storage parse error
  }
}

function saveOverrides() {
  localStorage.setItem(STORAGE_KEYS.OVERRIDES, JSON.stringify(state.overrides));
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
}

async function loadShelfData() {
  // 1. Load static daily-updated JSON (from GitHub Actions or sample)
  let remoteData = null;
  try {
    const res = await fetch('./data/shelf-data.json', { cache: 'no-store' });
    if (res.ok) remoteData = await res.json();
  } catch {
    // offline fallback handled by SW or cached live data
  }

  // 2. Compare against locally triggered Gemini API fetch if newer
  let liveData = null;
  try {
    liveData = JSON.parse(localStorage.getItem(STORAGE_KEYS.LIVE_DATA) || 'null');
  } catch {
    liveData = null;
  }

  if (liveData && (!remoteData || new Date(liveData.updatedAt) > new Date(remoteData.updatedAt))) {
    state.baseData = liveData;
  } else if (remoteData) {
    state.baseData = remoteData;
  }
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

// ============================================================================
// MERGED DATA ACCESSORS
// ============================================================================
function getCollection(type) {
  const base = state.baseData[type] || [];
  const custom = state.overrides.customItems[type] || [];
  return [...custom, ...base].map((item) => ({
    ...item,
    resolvedImage: state.overrides.photos[item.id] ?? item.imageUrl ?? '',
    liked: state.overrides.favorites.includes(item.id),
  }));
}

// ============================================================================
// RENDERING
// ============================================================================
function renderAll() {
  renderHeaderMeta();
  renderInks();
  renderPens();
  renderConan();
  renderBottomBar();
}

function renderHeaderMeta() {
  const el = document.getElementById('last-updated');
  if (!state.baseData.updatedAt) {
    el.textContent = 'データ未取得';
  } else {
    const d = new Date(state.baseData.updatedAt);
    const fmt = Number.isNaN(d.getTime())
      ? state.baseData.updatedAt
      : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')} 更新`;
    el.textContent = `✦ ${fmt}`;
  }
  document.getElementById('count-ink').textContent = getCollection('inks').length;
  document.getElementById('count-pen').textContent = getCollection('pens').length;
  document.getElementById('count-conan').textContent = getCollection('conan').length;
}

function renderBottomBar() {
  document.getElementById('fav-count').textContent = state.overrides.favorites.length;
  const favBtn = document.getElementById('btn-fav-only');
  favBtn.classList.toggle('active', state.favOnly);
  favBtn.querySelector('span').textContent = state.favOnly ? '♥' : '♡';
}

/* ---------- INK SWATCHBOOK (PATTERN B-2) ---------- */
function renderInks() {
  const grid = document.getElementById('ink-grid');
  let items = getCollection('inks');

  if (state.favOnly) items = items.filter((i) => i.liked);
  if (state.inkFilter === 'shimmer') {
    items = items.filter((i) => i.shimmer);
  } else if (state.inkFilter !== 'all') {
    items = items.filter((i) => i.colorFamily === state.inkFilter);
  }

  document.getElementById('ink-meta-count').textContent = `${items.length} 色`;

  if (items.length === 0) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">該当するインクがありません</div>`;
    return;
  }

  grid.innerHTML = items.map((ink) => {
    const colors = Array.isArray(ink.swatchColors) && ink.swatchColors.length >= 2
      ? ink.swatchColors
      : ['#1e4e68', '#3a7ca5', '#93c5fd'];
    const grad = `radial-gradient(circle at 28% 26%, ${colors[2] || colors[1]}, ${colors[1]} 54%, ${colors[0]} 100%)`;
    const swatchStrip = colors.map((c) => `<span class="ink-swatch-seg" style="background:${escapeAttr(c)};"></span>`).join('');
    const tagsHtml = (ink.tags || []).slice(0, 3).map((t) => `<span class="mini-tag">${escapeHtml(t)}</span>`).join('');
    const searchUrl = buildGoogleImageUrl(`${ink.brand || ''} ${ink.name} 万年筆 インク ボトル`);

    return `
      <article class="ink-card">
        <div class="ink-hero" style="background:${grad};">
          ${ink.resolvedImage ? `<img class="ink-hero-photo" src="${escapeAttr(ink.resolvedImage)}" alt="${escapeAttr(ink.name)}" loading="lazy" onerror="this.remove()" />` : ''}
          <div class="ink-hero-scrim"></div>
          <div class="ink-hero-top">
            <span class="ring-hole" aria-hidden="true"></span>
            <button class="heart-btn ${ink.liked ? 'liked' : ''}" data-like="${escapeAttr(ink.id)}" aria-label="お気に入り">${ink.liked ? '♥' : '♡'}</button>
          </div>
          <div class="ink-hero-bottom">
            <div class="ink-short-name">${escapeHtml(ink.shortName || ink.name)}</div>
            ${renderBottleSvg(ink.bottleShape, colors[1] || '#1e4e68')}
          </div>
        </div>
        <div class="ink-swatch-strip" title="色見本スウォッチ">${swatchStrip}</div>
        <div class="ink-body">
          <div class="ink-name">${escapeHtml(ink.name)}</div>
          <div class="ink-meta">${escapeHtml(ink.brand || '')}${ink.bottleLabel ? ` • ${escapeHtml(ink.bottleLabel)}` : ''}</div>
          <div class="ink-tags">${tagsHtml}</div>
          <div class="card-actions">
            <button class="action-link" data-photo-type="ink" data-photo-id="${escapeAttr(ink.id)}" data-photo-name="${escapeAttr(ink.name)}" data-photo-query="${escapeAttr(`${ink.brand || ''} ${ink.name} インク ボトル`)}">📷 写真</button>
            <a class="action-link" href="${ink.sourceUrl ? escapeAttr(ink.sourceUrl) : searchUrl}" target="_blank" rel="noopener noreferrer">${ink.sourceUrl ? '詳細 ↗' : '画像検索 ↗'}</a>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

/* ---------- FOUNTAIN PEN HORIZONTAL TRAY (PATTERN B-1) ---------- */
function renderPens() {
  const list = document.getElementById('pen-list');
  let items = getCollection('pens');

  if (state.favOnly) items = items.filter((p) => p.liked);
  if (state.penFilter !== 'all') items = items.filter((p) => p.shape === state.penFilter);

  document.getElementById('pen-meta-count').textContent = `${items.length} 本`;

  if (items.length === 0) {
    list.innerHTML = `<div class="empty-state">該当する万年筆がありません</div>`;
    return;
  }

  list.innerHTML = items.map((pen) => {
    const isOpen = state.expandedPens.has(pen.id);
    const badgeColor = pen.badgeColor || '#10b981';
    const searchUrl = buildGoogleImageUrl(`${pen.brand || ''} ${pen.name} 万年筆`);

    return `
      <article class="pen-tray-card">
        <div class="pen-tray-head">
          <span class="pen-badge" style="background:${badgeColor}24; color:${badgeColor};">${escapeHtml(pen.badge || pen.shapeLabel || 'ピックアップ')}</span>
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="pen-price">${escapeHtml(pen.price || '')}</span>
            <button class="heart-btn ${pen.liked ? 'liked' : ''}" data-like="${escapeAttr(pen.id)}" style="width:28px;height:28px;font-size:13px;" aria-label="お気に入り">${pen.liked ? '♥' : '♡'}</button>
          </div>
        </div>

        <div class="pen-stage">
          ${pen.resolvedImage
            ? `<img src="${escapeAttr(pen.resolvedImage)}" alt="${escapeAttr(pen.name)}" loading="lazy" onerror="this.outerHTML=window.__fallbackPenSvg('${escapeAttr(pen.id)}')" />`
            : renderPenSvg(pen)}
          <button class="photo-chip-btn" data-photo-type="pen" data-photo-id="${escapeAttr(pen.id)}" data-photo-name="${escapeAttr(pen.name)}" data-photo-query="${escapeAttr(`${pen.brand || ''} ${pen.name} 万年筆`)}">
            📷 ${pen.resolvedImage ? '写真変更' : '実物写真を追加'}
          </button>
        </div>

        <div class="pen-info">
          <div class="pen-title-row">
            <div class="pen-name">${escapeHtml(pen.name)}</div>
          </div>
          <div class="pen-sub">${escapeHtml(pen.brand || '')} • ${escapeHtml(pen.shapeLabel || '万年筆')}</div>

          <button class="pen-expand-btn" data-expand-pen="${escapeAttr(pen.id)}">
            <span>${isOpen ? 'スペック詳細を閉じる' : '軸スペック・Gemini要約を見る'}</span>
            <span>${isOpen ? '▲' : '▼'}</span>
          </button>

          <div class="pen-spec-drawer ${isOpen ? 'open' : ''}">
            <div class="spec-grid">
              <div class="spec-box">
                <div class="spec-label">ペン先</div>
                <div class="spec-val">${escapeHtml(pen.nib || '確認中')}</div>
              </div>
              <div class="spec-box">
                <div class="spec-label">吸入方式</div>
                <div class="spec-val">${escapeHtml(pen.filling || '確認中')}</div>
              </div>
            </div>
            <p style="margin:2px 0 4px; line-height:1.55;">${escapeHtml(pen.summary || '')}</p>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <a class="action-link" href="${searchUrl}" target="_blank" rel="noopener noreferrer">🔍 実物写真をもっと見る ↗</a>
              ${pen.sourceUrl ? `<a class="action-link" href="${escapeAttr(pen.sourceUrl)}" target="_blank" rel="noopener noreferrer">公式・記事 ↗</a>` : ''}
            </div>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

window.__fallbackPenSvg = (id) => {
  const pen = getCollection('pens').find((p) => p.id === id);
  return pen ? renderPenSvg(pen) : '';
};

/* ---------- DETECTIVE CONAN COLOR-BANDED CARDS (PATTERN B-2) ---------- */
function renderConan() {
  const list = document.getElementById('conan-list');
  let items = getCollection('conan');

  if (state.favOnly) items = items.filter((c) => c.liked);
  if (state.conanFilter !== 'all') items = items.filter((c) => c.category === state.conanFilter);

  document.getElementById('conan-meta-count').textContent = `${items.length} 件`;

  if (items.length === 0) {
    list.innerHTML = `<div class="empty-state">該当するコナン情報がありません</div>`;
    return;
  }

  const bandClassMap = {
    movie: 'band-movie',
    collab: 'band-collab',
    goods: 'band-goods',
    event: 'band-event',
  };
  const labelMap = {
    movie: '🎬 映画情報',
    collab: '☕ コラボ',
    goods: '🛍️ グッズ',
    event: '🎪 イベント',
  };

  list.innerHTML = items.map((item) => {
    const bandClass = bandClassMap[item.category] || 'band-goods';
    const catLabel = item.categoryLabel || labelMap[item.category] || '🔎 お知らせ';
    const searchUrl = buildGoogleImageUrl(`名探偵コナン ${item.title}`);

    return `
      <article class="conan-card">
        <div class="conan-band ${bandClass}">
          <span>${escapeHtml(catLabel)}</span>
          <span>${escapeHtml(item.dateLabel || item.addedDate || '')}</span>
        </div>
        <div class="conan-body">
          <div class="conan-top-row">
            ${item.resolvedImage ? `<img class="conan-thumb" src="${escapeAttr(item.resolvedImage)}" alt="${escapeAttr(item.title)}" loading="lazy" onerror="this.remove()" />` : ''}
            <div style="flex:1; min-width:0;">
              <div class="conan-title">${escapeHtml(item.title)}</div>
              <p class="conan-summary" style="margin:6px 0 0;">${escapeHtml(item.summary || '')}</p>
            </div>
          </div>
          <div class="card-actions">
            <div style="display:flex; gap:12px; align-items:center;">
              <button class="action-link" data-like="${escapeAttr(item.id)}">${item.liked ? '♥ 保存済' : '♡ 保存'}</button>
              <button class="action-link" data-photo-type="conan" data-photo-id="${escapeAttr(item.id)}" data-photo-name="${escapeAttr(item.title)}" data-photo-query="${escapeAttr(`名探偵コナン ${item.title}`)}">📷 画像</button>
            </div>
            <a class="action-link" href="${item.sourceUrl ? escapeAttr(item.sourceUrl) : searchUrl}" target="_blank" rel="noopener noreferrer">${item.sourceUrl ? '記事を開く ↗' : '検索 ↗'}</a>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

// ============================================================================
// CUSTOM SVG FALLBACK GENERATORS (PEN SILHOUETTE & INK BOTTLE)
// ============================================================================
function renderPenSvg(pen) {
  const body = pen.bodyColor || '#1e4e68';
  const stripe = pen.stripeColor || body;
  const accent = pen.accentColor || '#eab308';
  const nib = pen.nibColor || '#facc15';
  const gid = `g-${String(pen.id || 'pen').replace(/[^a-zA-Z0-9]/g, '')}`;

  if (pen.shape === 'straight') {
    return `
      <svg viewBox="0 0 280 64" aria-hidden="true">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${stripe}"/>
            <stop offset="22%" stop-color="${body}"/>
            <stop offset="40%" stop-color="${stripe}"/>
            <stop offset="62%" stop-color="${body}"/>
            <stop offset="80%" stop-color="${stripe}"/>
            <stop offset="100%" stop-color="${body}"/>
          </linearGradient>
        </defs>
        <rect x="18" y="21" width="22" height="22" rx="4" fill="#18181b"/>
        <rect x="38" y="21" width="4" height="22" fill="${accent}"/>
        <rect x="42" y="20" width="112" height="24" rx="2" fill="url(#${gid})"/>
        <rect x="154" y="21" width="10" height="22" fill="#0f172a" opacity="0.65"/>
        <path d="M164,21 L202,24 L202,40 L164,43 Z" fill="#18181b"/>
        <rect x="199" y="23" width="3" height="18" fill="${accent}"/>
        <path d="M202,25 L254,31.5 L258,32 L254,32.5 L202,39 Z" fill="${nib}"/>
        <line x1="218" y1="32" x2="255" y2="32" stroke="#52525b" stroke-width="1"/>
        <circle cx="218" cy="32" r="1.6" fill="#52525b"/>
      </svg>
    `;
  }

  const opacity = pen.shape === 'skeleton' ? '0.45' : '0.94';
  return `
    <svg viewBox="0 0 280 64" aria-hidden="true">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${body}"/>
          <stop offset="55%" stop-color="${stripe}"/>
          <stop offset="100%" stop-color="${body}"/>
        </linearGradient>
      </defs>
      <path d="M22,32 C22,21 38,20 52,20 L158,20 L158,44 L52,44 C38,44 22,43 22,32 Z" fill="url(#${gid})" opacity="${opacity}" stroke="${accent}" stroke-width="0.8"/>
      <rect x="48" y="30" width="98" height="4" rx="2" fill="#000" opacity="0.22"/>
      <rect x="154" y="20" width="4" height="24" fill="${accent}"/>
      <path d="M158,21 L198,24 L198,40 L158,43 Z" fill="#27272a"/>
      <path d="M198,25 L254,31.5 L258,32 L254,32.5 L198,39 Z" fill="${nib}"/>
      <line x1="216" y1="32" x2="255" y2="32" stroke="#52525b" stroke-width="1"/>
      <circle cx="216" cy="32" r="1.6" fill="#52525b"/>
    </svg>
  `;
}

function renderBottleSvg(shape, color) {
  if (shape === 'square') {
    return `
      <svg viewBox="0 0 40 48" class="ink-bottle-svg" aria-hidden="true">
        <rect x="13" y="4" width="14" height="8" rx="1.5" fill="#7f1d1d"/>
        <rect x="7" y="13" width="26" height="31" rx="3" fill="${escapeAttr(color)}" stroke="#ffffff" stroke-width="1.4"/>
        <rect x="12" y="23" width="16" height="12" rx="1.2" fill="#fef3c7" opacity="0.92"/>
      </svg>`;
  }
  if (shape === 'mini-square') {
    return `
      <svg viewBox="0 0 40 48" class="ink-bottle-svg" aria-hidden="true">
        <rect x="12" y="8" width="16" height="7" rx="1.5" fill="#27272a"/>
        <rect x="9" y="15" width="22" height="27" rx="2.5" fill="${escapeAttr(color)}" stroke="#ffffff" stroke-width="1.4"/>
        <rect x="13" y="23" width="14" height="11" rx="1" fill="#ffffff" opacity="0.92"/>
      </svg>`;
  }
  if (shape === 'round') {
    return `
      <svg viewBox="0 0 40 48" class="ink-bottle-svg" aria-hidden="true">
        <rect x="15" y="6" width="10" height="7" rx="1.5" fill="#e2e8f0"/>
        <circle cx="20" cy="29" r="14" fill="${escapeAttr(color)}" stroke="#ffffff" stroke-width="1.4"/>
        <rect x="13" y="25" width="14" height="8" rx="1" fill="#ffffff" opacity="0.9"/>
      </svg>`;
  }
  // Default: Iroshizuku oval glass bottle
  return `
    <svg viewBox="0 0 40 48" class="ink-bottle-svg" aria-hidden="true">
      <rect x="14" y="3" width="12" height="7" rx="1.5" fill="#18181b"/>
      <path d="M15,10 L25,10 L32,18 C34,21 34,40 30,44 L10,44 C6,40 6,21 8,18 Z" fill="${escapeAttr(color)}" stroke="#ffffff" stroke-width="1.4"/>
      <rect x="13" y="23" width="14" height="11" rx="1" fill="#ffffff" opacity="0.92"/>
    </svg>`;
}

// ============================================================================
// EVENTS & INTERACTIONS
// ============================================================================
function bindEvents() {
  // Top Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => {
        const active = b.dataset.tab === state.activeTab;
        b.classList.toggle('active', active);
        b.setAttribute('aria-selected', String(active));
      });
      document.querySelectorAll('.panel').forEach((p) => {
        p.classList.toggle('active', p.id === `panel-${state.activeTab}`);
      });
    });
  });

  // Filter Chips
  bindChipGroup('#ink-chips', (val) => { state.inkFilter = val; renderInks(); });
  bindChipGroup('#pen-chips', (val) => { state.penFilter = val; renderPens(); });
  bindChipGroup('#conan-chips', (val) => { state.conanFilter = val; renderConan(); });

  // Delegated clicks inside main content
  document.querySelector('.main-content').addEventListener('click', (e) => {
    const likeBtn = e.target.closest('[data-like]');
    if (likeBtn) {
      toggleFavorite(likeBtn.dataset.like);
      return;
    }

    const expandBtn = e.target.closest('[data-expand-pen]');
    if (expandBtn) {
      const id = expandBtn.dataset.expandPen;
      if (state.expandedPens.has(id)) state.expandedPens.delete(id);
      else state.expandedPens.add(id);
      renderPens();
      return;
    }

    const photoBtn = e.target.closest('[data-photo-id]');
    if (photoBtn) {
      openPhotoModal({
        type: photoBtn.dataset.photoType,
        id: photoBtn.dataset.photoId,
        name: photoBtn.dataset.photoName,
        query: photoBtn.dataset.photoQuery,
      });
    }
  });

  // Header Buttons
  document.getElementById('btn-refresh').addEventListener('click', () => triggerLiveGeminiFetch());
  document.getElementById('btn-theme').addEventListener('click', () => {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    state.settings.theme = next;
    saveSettings();
    applyTheme(next);
    showToast(next === 'dark' ? 'ダークモードにしました' : 'ライトモードにしました');
  });
  document.getElementById('btn-settings').addEventListener('click', () => {
    document.getElementById('input-api-key').value = state.settings.apiKey || '';
    document.getElementById('input-custom-topics').value = state.settings.customTopics || '';
    openModal('modal-settings');
  });

  // Bottom Bar Buttons
  document.getElementById('btn-fav-only').addEventListener('click', () => {
    state.favOnly = !state.favOnly;
    renderAll();
  });
  document.getElementById('btn-add').addEventListener('click', () => openModal('modal-add'));
  document.getElementById('btn-logs').addEventListener('click', () => {
    renderLogs();
    openModal('modal-logs');
  });

  // Close Modals
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) closeModal(bg.id);
    });
  });

  // Photo Modal Actions
  document.getElementById('photo-file-input').addEventListener('change', handlePhotoFileSelect);
  document.getElementById('btn-save-photo').addEventListener('click', () => {
    const target = state.photoModalTarget;
    if (!target) return;
    const urlVal = document.getElementById('photo-url-input').value.trim();
    if (!urlVal) {
      showToast('写真を選ぶか画像URLを入力してください');
      return;
    }
    state.overrides.photos[target.id] = urlVal;
    saveOverrides();
    closeModal('modal-photo');
    renderAll();
    showToast('実物写真を棚に反映しました');
  });
  document.getElementById('btn-clear-photo').addEventListener('click', () => {
    const target = state.photoModalTarget;
    if (!target) return;
    delete state.overrides.photos[target.id];
    saveOverrides();
    closeModal('modal-photo');
    renderAll();
    showToast('イラスト表示に戻しました');
  });

  // Settings Modal Actions
  document.getElementById('btn-save-settings').addEventListener('click', () => {
    state.settings.apiKey = document.getElementById('input-api-key').value.trim();
    state.settings.customTopics = document.getElementById('input-custom-topics').value.trim();
    saveSettings();
    closeModal('modal-settings');
    showToast('設定を保存しました');
  });
  document.getElementById('btn-fetch-now').addEventListener('click', () => {
    state.settings.apiKey = document.getElementById('input-api-key').value.trim();
    state.settings.customTopics = document.getElementById('input-custom-topics').value.trim();
    saveSettings();
    closeModal('modal-settings');
    triggerLiveGeminiFetch();
  });
  document.getElementById('btn-reset-demo').addEventListener('click', async () => {
    localStorage.removeItem(STORAGE_KEYS.LIVE_DATA);
    await loadShelfData();
    closeModal('modal-settings');
    renderAll();
    showToast('初期サンプルデータに戻しました');
  });

  // Manual Add Modal
  document.getElementById('add-type').addEventListener('change', (e) => {
    const t = e.target.value;
    document.getElementById('add-color-row').style.display = t === 'conan' ? 'none' : 'block';
    document.getElementById('add-conan-cat-row').style.display = t === 'conan' ? 'block' : 'none';
    document.getElementById('add-extra-label').textContent = t === 'conan' ? '日程・締切ラベル（例：1/15締切）' : 'ブランド名（例：パイロット）';
  });
  document.getElementById('btn-submit-add').addEventListener('click', handleManualAdd);
}

function bindChipGroup(selector, onChange) {
  const container = document.querySelector(selector);
  container.addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    container.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    onChange(chip.dataset.filter);
  });
}

function toggleFavorite(id) {
  const idx = state.overrides.favorites.indexOf(id);
  if (idx >= 0) state.overrides.favorites.splice(idx, 1);
  else state.overrides.favorites.push(id);
  saveOverrides();
  renderAll();
}

// ============================================================================
// PHOTO UPLOAD (WITH CLIENT-SIDE RESIZE FOR ANDROID STORAGE)
// ============================================================================
function openPhotoModal(target) {
  state.photoModalTarget = target;
  document.getElementById('photo-target-name').textContent = target.name;
  document.getElementById('photo-file-input').value = '';
  const current = state.overrides.photos[target.id] || '';
  document.getElementById('photo-url-input').value = current.startsWith('data:') ? '' : current;
  document.getElementById('btn-google-img-search').href = buildGoogleImageUrl(target.query || target.name);
  openModal('modal-photo');
}

function handlePhotoFileSelect(e) {
  const file = e.target.files?.[0];
  if (!file || !state.photoModalTarget) return;

  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 640;
      const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * ratio);
      canvas.height = Math.round(img.height * ratio);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
      state.overrides.photos[state.photoModalTarget.id] = dataUrl;
      saveOverrides();
      closeModal('modal-photo');
      renderAll();
      showToast('写真を圧縮して保存しました');
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

// ============================================================================
// MANUAL ADD ITEM
// ============================================================================
function handleManualAdd() {
  const type = document.getElementById('add-type').value;
  const name = document.getElementById('add-name').value.trim();
  if (!name) {
    showToast('名前またはタイトルを入力してください');
    return;
  }
  const extra = document.getElementById('add-extra').value.trim();
  const color = document.getElementById('add-color').value || '#1e4e68';
  const summary = document.getElementById('add-summary').value.trim();
  const imageUrl = document.getElementById('add-image').value.trim();
  const today = new Date().toISOString().slice(0, 10);
  const id = `custom-${type}-${Date.now()}`;

  if (type === 'ink') {
    state.overrides.customItems.inks.unshift({
      id,
      name,
      shortName: name.slice(0, 8),
      brand: extra || 'マイ登録',
      bottleShape: 'oval',
      bottleLabel: 'ボトルインク',
      colorFamily: guessColorFamily(color),
      swatchColors: [shadeColor(color, -35), color, shadeColor(color, 35)],
      shimmer: false,
      tags: ['手動追加'],
      summary,
      imageUrl,
      addedDate: today,
    });
  } else if (type === 'pen') {
    state.overrides.customItems.pens.unshift({
      id,
      name,
      brand: extra || 'マイ登録',
      badge: 'マイ追加',
      badgeColor: '#3b82f6',
      shape: 'cigar',
      shapeLabel: 'バランス型',
      bodyColor: color,
      stripeColor: shadeColor(color, -25),
      accentColor: '#eab308',
      nibColor: '#facc15',
      nib: '—',
      filling: '—',
      price: '',
      summary,
      imageUrl,
      addedDate: today,
    });
  } else {
    const cat = document.getElementById('add-conan-cat').value;
    state.overrides.customItems.conan.unshift({
      id,
      category: cat,
      dateLabel: extra || today,
      title: name,
      summary,
      imageUrl,
      addedDate: today,
    });
  }

  saveOverrides();
  document.getElementById('add-name').value = '';
  document.getElementById('add-summary').value = '';
  document.getElementById('add-image').value = '';
  closeModal('modal-add');
  renderAll();
  showToast('棚に追加しました！');
}

// ============================================================================
// LIVE CLIENT-SIDE GEMINI API FETCH (FREE TIER, WITH MODEL FALLBACK)
// ============================================================================
const GEMINI_MODEL_CANDIDATES = [
  'gemini-3.5-flash-lite',
  'gemini-helium',
  'gemini-flash-lite-latest',
  'gemini-3.1-flash-lite',
];

async function callGeminiClientWithFallback(apiKey, prompt) {
  let lastError = null;

  for (const model of GEMINI_MODEL_CANDIDATES) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.6,
          responseMimeType: 'application/json',
        },
      }),
    });

    if (res.ok) {
      const json = await res.json();
      return { json, usedModel: model };
    }

    lastError = new Error(`API HTTP ${res.status} (${model})`);
    if (res.status === 429 || res.status === 404) {
      continue;
    }
    throw lastError;
  }

  throw lastError || new Error('利用可能なGeminiモデルで取得できませんでした');
}

async function triggerLiveGeminiFetch() {
  if (!state.settings.apiKey) {
    showToast('先に ⚙ 設定から Gemini API キーを入力してください');
    openModal('modal-settings');
    return;
  }

  const btn = document.getElementById('btn-refresh');
  btn.classList.add('spinning');
  showToast('Geminiが注目情報を整理して棚に並べています…');

  const todayJst = new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const extra = state.settings.customTopics ? `追加の関心キーワード: ${state.settings.customTopics}` : '';
  const prompt = `
あなたは日本の文具・名探偵コナン情報キュレーターです。
本日（${todayJst}）の季節感やトレンドを踏まえ、「万年筆」「万年筆インク」「名探偵コナン（映画・コラボ・グッズ・イベント）」の注目トピック・名品・定番＆話題アイテムを日本語で厳選し、以下の厳密なJSONのみを返してください（Markdownコードブロック不要）。
${extra}

JSON形式:
{
  "inks": [
    {
      "id": "ユニークID",
      "name": "インク名",
      "shortName": "6文字以内の略称",
      "brand": "メーカー名",
      "bottleShape": "oval | square | mini-square | round",
      "bottleLabel": "容量と瓶の形",
      "colorFamily": "cool | pink | warm",
      "swatchColors": ["#濃いHex", "#標準Hex", "#淡いHex"],
      "shimmer": true または false,
      "tags": ["特徴タグ1", "特徴タグ2"],
      "price": "税込価格",
      "summary": "60文字以内の見やすい要約",
      "imageUrl": "公式画像URL（不明なら空文字）",
      "sourceUrl": "実在する公式サイトURL（不明なら空文字）"
    }
  ],
  "pens": [
    {
      "id": "ユニークID",
      "name": "万年筆モデル名",
      "brand": "メーカー名",
      "badge": "新作 / 限定 / 再入荷 など",
      "badgeColor": "#10b981",
      "shape": "straight | cigar | skeleton",
      "shapeLabel": "ストレート型 / バランス型 / スケルトン",
      "bodyColor": "#軸の代表Hex",
      "stripeColor": "#濃い軸Hex",
      "accentColor": "#金属パーツHex",
      "nibColor": "#ペン先Hex",
      "nib": "ペン先素材・字幅",
      "filling": "吸入方式",
      "price": "税込価格",
      "summary": "70文字以内の見やすい要約",
      "imageUrl": "公式画像URL（不明なら空文字）",
      "sourceUrl": "実在する公式サイトURL（不明なら空文字）"
    }
  ],
  "conan": [
    {
      "id": "ユニークID",
      "category": "movie | collab | goods | event",
      "dateLabel": "発売日や締切など短い日程表記",
      "title": "わかりやすい見出し",
      "summary": "70文字以内の要約",
      "imageUrl": "",
      "sourceUrl": "実在する公式サイトURL（不明なら空文字）"
    }
  ]
}
各カテゴリ3〜4件ずつ返してください。`;

  try {
    const { json, usedModel } = await callGeminiClientWithFallback(state.settings.apiKey, prompt);
    const rawText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n') || '';
    const parsed = extractJson(rawText);

    if (!parsed || (!parsed.inks && !parsed.pens && !parsed.conan)) {
      throw new Error('JSONの解析に失敗しました');
    }

    const now = new Date().toISOString();
    const nextData = {
      updatedAt: now,
      source: `gemini-live-${usedModel}`,
      inks: parsed.inks || state.baseData.inks,
      pens: parsed.pens || state.baseData.pens,
      conan: parsed.conan || state.baseData.conan,
      logs: [
        {
          at: now,
          summary: `Gemini APIライブ取得 [${usedModel}]（インク${(parsed.inks || []).length}・万年筆${(parsed.pens || []).length}・コナン${(parsed.conan || []).length}）`,
        },
        ...(state.baseData.logs || []).slice(0, 14),
      ],
    };

    state.baseData = nextData;
    localStorage.setItem(STORAGE_KEYS.LIVE_DATA, JSON.stringify(nextData));
    renderAll();
    showToast(`✦ 趣味棚を更新しました！（${usedModel}）`);
  } catch (err) {
    showToast(`取得に失敗しました：${err.message}`);
  } finally {
    btn.classList.remove('spinning');
  }
}

// ============================================================================
// UTILITIES
// ============================================================================
function renderLogs() {
  const container = document.getElementById('logs-list');
  const logs = state.baseData.logs || [];
  if (logs.length === 0) {
    container.innerHTML = `<div class="empty-state">更新履歴はまだありません</div>`;
    return;
  }
  container.innerHTML = logs.map((log) => {
    const d = new Date(log.at);
    const label = Number.isNaN(d.getTime()) ? log.at : d.toLocaleString('ja-JP');
    return `
      <div style="padding:10px 12px; border-radius:12px; background:var(--surface-alt); border:1px solid var(--border); font-size:12px;">
        <div style="color:var(--text-muted); margin-bottom:2px;">${escapeHtml(label)}</div>
        <div style="font-weight:600;">${escapeHtml(log.summary)}</div>
      </div>`;
  }).join('');
}

function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : text.trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1) return null;
  return JSON.parse(candidate.slice(start, end + 1));
}

function applyTheme(theme) {
  if (theme === 'dark' || theme === 'light') {
    document.documentElement.setAttribute('data-theme', theme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
}

function openModal(id) {
  const el = document.getElementById(id);
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
}

function closeModal(id) {
  const el = document.getElementById(id);
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function buildGoogleImageUrl(q) {
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(q)}`;
}

function guessColorFamily(hex) {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (r > g + 35 && r > b) return b > 90 ? 'pink' : 'warm';
  return 'cool';
}

function shadeColor(hex, percent) {
  const num = parseInt(hex.replace('#', ''), 16);
  const amt = Math.round(2.55 * percent);
  const R = Math.max(0, Math.min(255, (num >> 16) + amt));
  const G = Math.max(0, Math.min(255, ((num >> 8) & 0x00ff) + amt));
  const B = Math.max(0, Math.min(255, (num & 0x0000ff) + amt));
  return `#${((1 << 24) + (R << 16) + (G << 8) + B).toString(16).slice(1)}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeAttr(str) {
  return escapeHtml(str);
}

init();
