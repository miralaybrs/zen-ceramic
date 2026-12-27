import './style.css';
import { PotteryScene } from './scene.js';
import { deleteFromArchive, loadArchive, saveToArchive } from './archive.js';
import { CLAY_PRESETS, CLAY_TYPES } from './clay.js';
import {
  SHOP_ORDERS,
  buildOrderSilhouetteSvg,
  computeFormSimilarity,
  evaluateOrderDelivery,
  getTotalStars,
  isOrderUnlocked,
  loadShopProgress,
  recordShopCompletion
} from './orders.js';

const canvas = document.getElementById('pottery-canvas');
const stage = document.getElementById('stage');

const loadingScreen = document.getElementById('loading-screen');
const loadingFooter = document.getElementById('loading-footer');
const loadingFill = document.getElementById('loading-bar-fill');
const loadingPct = document.getElementById('loading-pct');
const loadingStatus = document.getElementById('loading-status');
const modeMenu = document.getElementById('mode-menu');
const btnModeSandbox = document.getElementById('btn-mode-sandbox');
const btnModeShop = document.getElementById('btn-mode-shop');

const potteryScene = new PotteryScene(canvas, stage);

// Preload all textures, fonts, and ambient music before revealing mode selection
const PRELOAD_IMAGES = [
  'assets/atolye.jpg',
  'assets/firin.jpg',
  'assets/boyama.jpg',
  'assets/galeri.jpg',
  'assets/tahta.jpeg',
  'assets/tahta_deepth.jpeg',
  'assets/clay_01.webp',
  'assets/clay_02.webp',
  'assets/clay_03.webp',
  'assets/clay_04.webp',
  'assets/clay_05.webp'
];

function preloadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve();
    img.onerror = () => resolve();
    img.src = src;
  });
}

async function preloadAllAssets() {
  const startTime = performance.now();
  const totalTasks = PRELOAD_IMAGES.length + 3; // images + HDRI + fonts + music
  let completed = 0;

  const tick = (label) => {
    completed++;
    const pct = Math.min(100, Math.round((completed / totalTasks) * 100));
    if (loadingFill) loadingFill.style.width = `${pct}%`;
    if (loadingPct) loadingPct.textContent = `${pct}%`;
    if (loadingStatus && label) loadingStatus.textContent = label;
  };

  const tasks = [
    ...PRELOAD_IMAGES.map((src) =>
      preloadImage(src).then(() => tick('Kil ve atölye dokuları yükleniyor...'))
    ),
    (potteryScene.envReadyPromise || Promise.resolve()).then(() =>
      tick('Stüdyo HDR ışığı hazırlanıyor...')
    ),
    (document.fonts ? document.fonts.ready : Promise.resolve()).then(() =>
      tick('Yazı tipleri hazırlanıyor...')
    ),
    potteryScene.audio.waitForMusicReady(2500).then(() =>
      tick('Atölye sesi hazırlanıyor...')
    )
  ];

  await Promise.all(tasks);

  if (loadingStatus) loadingStatus.textContent = 'Hazır!';
  potteryScene.start();

  // Reveal Sandbox / Mağaza mode selection buttons right on the Zen Ceramic cover!
  const elapsed = performance.now() - startTime;
  const remaining = Math.max(200, 750 - elapsed);
  setTimeout(() => {
    if (loadingFooter) loadingFooter.classList.add('is-hidden');
    if (modeMenu) modeMenu.classList.remove('is-hidden');
  }, remaining);
}

preloadAllAssets();

if (btnModeSandbox) {
  btnModeSandbox.addEventListener('click', () => {
    potteryScene.audio.unlock();
    exitShopMode();
    if (loadingScreen) loadingScreen.classList.add('is-done');
  });
}

if (btnModeShop) {
  btnModeShop.addEventListener('click', () => {
    potteryScene.audio.unlock();
    if (loadingScreen) loadingScreen.classList.add('is-done');
    openShopBook();
  });
}

// Mobile browsers block autoplay until first tap — unlock Web Audio GainNode & ambient music on first touch
const startMusicOnFirstGesture = () => {
  potteryScene.audio.unlock();
};
document.addEventListener('pointerdown', startMusicOnFirstGesture, { once: true, capture: true });
document.addEventListener('touchstart', startMusicOnFirstGesture, { once: true, capture: true });

// Music toggle button (bottom-left)
const btnMusicToggle = document.getElementById('btn-music-toggle');
if (btnMusicToggle) {
  btnMusicToggle.addEventListener('click', () => {
    const isPlaying = potteryScene.audio.toggleMusic();
    btnMusicToggle.classList.toggle('is-muted', !isPlaying);
    btnMusicToggle.setAttribute('aria-pressed', String(isPlaying));
  });
}

// Opening 2-step setup flow (Size -> Clay Color -> Start; locked during sculpting)
const setupOverlay = document.getElementById('setup-overlay');
const stepSizeEl = document.getElementById('setup-step-size');
const stepClayEl = document.getElementById('setup-step-clay');
const hudTopEl = document.getElementById('hud-top');
const wheelIndicatorEl = document.getElementById('wheel-indicator');

const btnSetupNext = document.getElementById('btn-setup-next');
const btnSetupBack = document.getElementById('btn-setup-back');
const btnSetupStart = document.getElementById('btn-setup-start');

const sizeCards = document.querySelectorAll('.size-card');
sizeCards.forEach((btn) => {
  btn.addEventListener('click', () => {
    const size = btn.dataset.size;
    potteryScene.setClaySize(size);
    sizeCards.forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-selected', active);
      b.setAttribute('aria-checked', String(active));
    });
  });
});

const claySwatches = document.querySelectorAll('.clay-swatch');
claySwatches.forEach((btn) => {
  btn.addEventListener('click', () => {
    const clayType = btn.dataset.clay;
    potteryScene.setClayType(clayType);
    claySwatches.forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-selected', active);
      b.setAttribute('aria-checked', String(active));
    });
  });
});

btnSetupNext.addEventListener('click', () => {
  stepSizeEl.classList.add('is-hidden');
  stepClayEl.classList.remove('is-hidden');
});

btnSetupBack.addEventListener('click', () => {
  stepClayEl.classList.add('is-hidden');
  stepSizeEl.classList.remove('is-hidden');
});

const btnOpenArchive = document.getElementById('btn-open-archive');
const archiveCountEl = document.getElementById('archive-count');
const archiveModal = document.getElementById('archive-modal');
const archiveGrid = document.getElementById('archive-grid');
const btnCloseArchive = document.getElementById('btn-close-archive');
const btnSaveArchive = document.getElementById('btn-save-archive');
const showcaseTitleEl = document.getElementById('showcase-title');

let currentPieceSaved = false;

function refreshArchiveUI() {
  const list = loadArchive();
  if (archiveCountEl) archiveCountEl.textContent = String(list.length);
  if (!archiveGrid) return;

  if (list.length === 0) {
    archiveGrid.innerHTML =
      '<div class="archive-empty">Henüz arşivlenmiş eserin yok.<br/>İlk çömleğini fırınla ve <strong>Arşive Ekle</strong>!</div>';
    return;
  }

  archiveGrid.innerHTML = '';
  for (const item of list) {
    const card = document.createElement('div');
    card.className = 'archive-item';
    card.innerHTML = `
      <img class="archive-item__img" src="${item.thumb}" alt="${item.name}" loading="lazy" />
      <div class="archive-item__meta">
        <div class="archive-item__name">${item.name}</div>
        <div class="archive-item__date">${item.sizeKey} · ${item.createdAt}</div>
      </div>
      <button type="button" class="archive-item__del" aria-label="Sil" title="Sil">✕</button>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('.archive-item__del')) return;
      archiveModal.classList.add('is-hidden');
      setupOverlay.classList.add('is-hidden');
      hudTopEl.classList.add('is-hidden');
      if (paintHud) paintHud.classList.add('is-hidden');
      if (wheelIndicatorEl) wheelIndicatorEl.classList.add('is-hidden');
      stage.classList.remove('is-firing', 'is-showcase');
      stage.classList.add('is-archive');
      if (showcaseTitleEl) showcaseTitleEl.textContent = item.name;
      currentPieceSaved = true;
      if (btnSaveArchive) {
        btnSaveArchive.classList.add('is-hidden');
      }
      if (btnOpenPaint) {
        btnOpenPaint.classList.add('is-hidden');
      }
      if (btnOpenStamp) {
        btnOpenStamp.classList.add('is-hidden');
      }
      if (btnPeekBottom) {
        btnPeekBottom.classList.remove('is-saved');
        btnPeekBottom.textContent = 'Altına Bak';
      }
      if (btnOpenArchive) btnOpenArchive.classList.remove('is-hidden');
      showcaseHud.classList.remove('is-hidden');
      potteryScene.openArchivedPiece(item);
      setCamRailVisible(true);
    });

    const delBtn = card.querySelector('.archive-item__del');
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      deleteFromArchive(item.id);
      refreshArchiveUI();
    });

    archiveGrid.appendChild(card);
  }
}

refreshArchiveUI();

if (btnOpenArchive) {
  btnOpenArchive.addEventListener('click', () => {
    refreshArchiveUI();
    archiveModal.classList.remove('is-hidden');
  });
}

if (btnCloseArchive) {
  btnCloseArchive.addEventListener('click', () => {
    archiveModal.classList.add('is-hidden');
  });
}

if (archiveModal) {
  archiveModal.addEventListener('click', (e) => {
    if (e.target === archiveModal) {
      archiveModal.classList.add('is-hidden');
    }
  });
}

btnSetupStart.addEventListener('click', () => {
  setupOverlay.classList.add('is-hidden');
  hudTopEl.classList.remove('is-hidden');
  if (btnOpenArchive) btnOpenArchive.classList.add('is-hidden');
  if (wheelIndicatorEl && !wheelIndicatorEl.classList.contains('is-dismissed')) {
    wheelIndicatorEl.classList.remove('is-hidden');
  }
  potteryScene.startSession();
  setCamRailVisible(true);
});

// Wire Uzat / Bastır (tap + press-and-hold) and Baştan buttons
function bindHoldButton(btn, dir) {
  const start = (e) => {
    e.preventDefault();
    btn.classList.add('is-active');
    potteryScene.setHeightAction(dir);
    try {
      btn.setPointerCapture(e.pointerId);
    } catch (_) {}
  };

  const stop = (e) => {
    btn.classList.remove('is-active');
    potteryScene.setHeightAction(0);
    try {
      btn.releasePointerCapture(e.pointerId);
    } catch (_) {}
  };

  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('lostpointercapture', stop);
}

const btnUndoClay = document.getElementById('btn-undo-clay');
const btnExtend = document.getElementById('btn-extend');
const btnPress = document.getElementById('btn-press');
const btnReset = document.getElementById('btn-reset');
const btnFinish = document.getElementById('btn-finish');

const btnOpenStamp = document.getElementById('btn-open-stamp');
const btnPeekBottom = document.getElementById('btn-peek-bottom');
const stampModal = document.getElementById('stamp-modal');
const stampInput = document.getElementById('stamp-input');
const btnStampCancel = document.getElementById('btn-stamp-cancel');
const btnStampApply = document.getElementById('btn-stamp-apply');
let selectedStampStyle = 'seal';

if (btnUndoClay) {
  btnUndoClay.addEventListener('click', () => {
    potteryScene.undoClay();
  });
}

const kilnOverlay = document.getElementById('kiln-overlay');
const kilnTempEl = document.getElementById('kiln-temp');
const showcaseHud = document.getElementById('showcase-hud');
const btnPhoto = document.getElementById('btn-photo');
const btnNewPiece = document.getElementById('btn-new-piece');

bindHoldButton(btnExtend, 1);
bindHoldButton(btnPress, -1);

const btnOpenPaint = document.getElementById('btn-open-paint');
const paintHud = document.getElementById('paint-hud');
const btnGlazeToggle = document.getElementById('btn-glaze-toggle');
const btnClearPaint = document.getElementById('btn-clear-paint');
const btnDonePaint = document.getElementById('btn-done-paint');

function returnToSetup() {
  potteryScene.enterSetupMode();
  stage.classList.remove('is-firing', 'is-showcase', 'is-archive');
  hudTopEl.classList.add('is-hidden');
  kilnOverlay.classList.add('is-hidden');
  showcaseHud.classList.add('is-hidden');
  if (paintHud) paintHud.classList.add('is-hidden');
  if (btnSaveArchive) btnSaveArchive.classList.remove('is-hidden');
  if (btnOpenPaint) btnOpenPaint.classList.remove('is-hidden');
  if (btnOpenStamp) {
    btnOpenStamp.classList.remove('is-hidden', 'is-saved');
    btnOpenStamp.textContent = 'Damga Bas';
  }
  if (btnPeekBottom) {
    btnPeekBottom.classList.remove('is-saved');
    btnPeekBottom.textContent = 'Altına Bak';
  }
  if (stampModal) stampModal.classList.add('is-hidden');
  if (btnGlazeToggle) {
    btnGlazeToggle.classList.remove('is-active');
    btnGlazeToggle.setAttribute('aria-pressed', 'false');
  }
  if (btnOpenArchive) btnOpenArchive.classList.remove('is-hidden');
  if (wheelIndicatorEl) {
    wheelIndicatorEl.classList.add('is-hidden');
  }
  stepClayEl.classList.add('is-hidden');
  stepSizeEl.classList.remove('is-hidden');
  setupOverlay.classList.remove('is-hidden');
  setCamRailVisible(false);
  if (activeOrder) {
    // In Shop Mode, clicking "Baştan" or "Yeni Parça" returns cleanly to the Order Book
    openShopBook();
  }
}

// Clicking "Baştan" resets the clay and re-opens the 2-step Size/Clay setup
btnReset.addEventListener('click', returnToSetup);
btnNewPiece.addEventListener('click', returnToSetup);

// Clicking "Fırınla" runs the 1050°C kiln sequence and switches to the 360° Showcase scene
btnFinish.addEventListener('click', () => {
  hudTopEl.classList.add('is-hidden');
  if (wheelIndicatorEl) wheelIndicatorEl.classList.add('is-hidden');
  if (btnOpenArchive) btnOpenArchive.classList.add('is-hidden');
  stage.classList.remove('is-archive');
  stage.classList.add('is-firing');
  kilnOverlay.classList.remove('is-hidden');
  if (orderHudEl) orderHudEl.classList.add('is-hidden');
  setCamRailVisible(false);

  currentPieceSaved = false;
  if (btnSaveArchive) {
    btnSaveArchive.classList.remove('is-hidden', 'is-saved');
    btnSaveArchive.textContent = 'Arşive Ekle';
  }
  if (btnOpenPaint) {
    btnOpenPaint.classList.remove('is-hidden');
  }
  if (btnOpenStamp) {
    btnOpenStamp.classList.remove('is-hidden', 'is-saved');
    btnOpenStamp.textContent = 'Damga Bas';
  }
  if (btnPeekBottom) {
    btnPeekBottom.classList.remove('is-saved');
    btnPeekBottom.textContent = 'Altına Bak';
  }
  if (showcaseTitleEl) showcaseTitleEl.textContent = 'Fırından Çıktı · 1050°C';

  potteryScene.startFiring(
    (tempC) => {
      if (kilnTempEl) kilnTempEl.textContent = `${tempC}°C`;
    },
    () => {
      stage.classList.remove('is-firing');
      stage.classList.add('is-showcase');
      kilnOverlay.classList.add('is-hidden');
      showcaseHud.classList.remove('is-hidden');
      if (btnOpenArchive) btnOpenArchive.classList.remove('is-hidden');
      if (btnDeliverOrder) btnDeliverOrder.classList.toggle('is-hidden', !activeOrder);
      if (orderHudEl && activeOrder) {
        orderHudEl.classList.remove('is-hidden');
        updateLiveOrderSimilarity();
      }
      setCamRailVisible(true);
    }
  );
});

if (btnSaveArchive) {
  btnSaveArchive.addEventListener('click', () => {
    if (currentPieceSaved) return;
    const state = potteryScene.clay.exportState();
    const thumb = potteryScene.captureThumbnail();
    const saved = saveToArchive(state, thumb);
    currentPieceSaved = true;
    btnSaveArchive.textContent = '✓ Arşivlendi';
    btnSaveArchive.classList.add('is-saved');
    if (showcaseTitleEl) showcaseTitleEl.textContent = saved.name;
    refreshArchiveUI();
  });
}

btnPhoto.addEventListener('click', () => {
  potteryScene.capturePhoto();
});

// Phase 3: Ceramic Paint, Pattern & Glaze controls
if (btnOpenPaint) {
  btnOpenPaint.addEventListener('click', () => {
    showcaseHud.classList.add('is-hidden');
    if (orderHudEl) orderHudEl.classList.add('is-hidden');
    if (btnOpenArchive) btnOpenArchive.classList.add('is-hidden');
    if (paintHud) paintHud.classList.remove('is-hidden');
    if (btnGlazeToggle) {
      const isGloss = potteryScene.clay.glazeMode === 'gloss';
      btnGlazeToggle.classList.toggle('is-active', isGloss);
      btnGlazeToggle.setAttribute('aria-pressed', String(isGloss));
    }
    potteryScene.enterPaintMode();
    setCamRailVisible(true);
  });
}

if (btnDonePaint) {
  btnDonePaint.addEventListener('click', () => {
    if (paintHud) paintHud.classList.add('is-hidden');
    showcaseHud.classList.remove('is-hidden');
    if (orderHudEl && activeOrder) orderHudEl.classList.remove('is-hidden');
    if (btnOpenArchive) btnOpenArchive.classList.remove('is-hidden');
    // Allow saving the newly painted version to archive
    currentPieceSaved = false;
    if (btnSaveArchive) {
      btnSaveArchive.textContent = 'Arşive Ekle';
      btnSaveArchive.classList.remove('is-saved');
    }
    potteryScene.exitPaintMode();
    setCamRailVisible(true);
  });
}

const btnUndoPaint = document.getElementById('btn-undo-paint');
if (btnUndoPaint) {
  btnUndoPaint.addEventListener('click', () => {
    potteryScene.undoPaint();
  });
}

if (btnClearPaint) {
  btnClearPaint.addEventListener('click', () => {
    potteryScene.clearPaint();
  });
}

// Artist Bottom Stamp modal controls
const stampStyleBtns = document.querySelectorAll('.stamp-style-btn');
stampStyleBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    selectedStampStyle = btn.dataset.style || 'seal';
    stampStyleBtns.forEach((b) => b.classList.toggle('is-selected', b === btn));
  });
});

if (btnOpenStamp && stampModal) {
  btnOpenStamp.addEventListener('click', () => {
    stampModal.classList.remove('is-hidden');
    if (stampInput) {
      stampInput.focus();
      stampInput.select();
    }
  });
}

if (btnStampCancel && stampModal) {
  btnStampCancel.addEventListener('click', () => {
    stampModal.classList.add('is-hidden');
  });
}

if (btnStampApply && stampModal) {
  btnStampApply.addEventListener('click', () => {
    const sig = stampInput ? stampInput.value : 'ZEN';
    potteryScene.applyArtistStamp(sig, selectedStampStyle);
    stampModal.classList.add('is-hidden');
    if (btnOpenStamp) {
      btnOpenStamp.textContent = '✓ Damgalı';
      btnOpenStamp.classList.add('is-saved');
    }
    if (btnPeekBottom) {
      btnPeekBottom.textContent = 'Düzelt';
      btnPeekBottom.classList.add('is-saved');
    }
    currentPieceSaved = false;
    if (btnSaveArchive) {
      btnSaveArchive.textContent = 'Arşive Ekle';
      btnSaveArchive.classList.remove('is-saved');
    }
  });
}

if (btnPeekBottom) {
  btnPeekBottom.addEventListener('click', () => {
    const peeking = potteryScene.toggleBottomPeek();
    btnPeekBottom.textContent = peeking ? 'Düzelt' : 'Altına Bak';
    btnPeekBottom.classList.toggle('is-saved', peeking);
  });
}

if (btnGlazeToggle) {
  btnGlazeToggle.addEventListener('click', () => {
    const nextGloss = potteryScene.clay.glazeMode !== 'gloss';
    potteryScene.setGlazeMode(nextGloss ? 'gloss' : 'matte');
    btnGlazeToggle.classList.toggle('is-active', nextGloss);
    btnGlazeToggle.setAttribute('aria-pressed', String(nextGloss));
  });
}

const paintColorBtns = document.querySelectorAll('.paint-color');
paintColorBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    potteryScene.setPaintColor(btn.dataset.color);
    paintColorBtns.forEach((b) => b.classList.toggle('is-selected', b === btn));
  });
});

const patternBtns = document.querySelectorAll('.pattern-btn[data-pattern]');
patternBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    potteryScene.setPaintPattern(btn.dataset.pattern);
    patternBtns.forEach((b) => b.classList.toggle('is-selected', b === btn));
  });
});

const paintSizeBtns = document.querySelectorAll('.paint-size-btn');
paintSizeBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    potteryScene.setPaintSize(parseFloat(btn.dataset.psize) || 1.0);
    paintSizeBtns.forEach((b) => b.classList.toggle('is-selected', b === btn));
  });
});

const btnFillAll = document.getElementById('btn-fill-all');
if (btnFillAll) {
  btnFillAll.addEventListener('click', () => {
    potteryScene.fillAllPaint();
  });
}

// Global Right-Side Vertical Camera Elevation Slider
const camRailEl = document.getElementById('cam-pitch-rail');
const camTrackEl = document.getElementById('cam-pitch-track');
const camFillEl = document.getElementById('cam-pitch-fill');
const camThumbEl = document.getElementById('cam-pitch-thumb');
const btnCamReset = document.getElementById('btn-cam-reset');

function renderCamRailNorm(norm) {
  const pct = Math.round(Math.max(0, Math.min(1, norm)) * 100);
  if (camFillEl) camFillEl.style.height = `${pct}%`;
  if (camThumbEl) camThumbEl.style.bottom = `${pct}%`;
  if (camTrackEl) camTrackEl.setAttribute('aria-valuenow', String(pct));
}

function setCamRailVisible(show) {
  if (!camRailEl) return;
  camRailEl.classList.toggle('is-hidden', !show);
  if (show) {
    renderCamRailNorm(potteryScene.getCameraPitchNorm());
  }
}

if (camTrackEl) {
  const applyPointer = (e) => {
    const rect = camTrackEl.getBoundingClientRect();
    const norm = 1 - (e.clientY - rect.top) / Math.max(1, rect.height);
    const clamped = Math.max(0, Math.min(1, norm));
    potteryScene.setCameraPitchNorm(clamped);
    renderCamRailNorm(clamped);
  };

  camTrackEl.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (camRailEl) camRailEl.classList.add('is-dragging');
    try {
      camTrackEl.setPointerCapture(e.pointerId);
    } catch (_) {}
    applyPointer(e);
  });

  camTrackEl.addEventListener('pointermove', (e) => {
    if (!camRailEl || !camRailEl.classList.contains('is-dragging')) return;
    e.preventDefault();
    e.stopPropagation();
    applyPointer(e);
  });

  const endDrag = (e) => {
    if (camRailEl) camRailEl.classList.remove('is-dragging');
    try {
      camTrackEl.releasePointerCapture(e.pointerId);
    } catch (_) {}
  };
  camTrackEl.addEventListener('pointerup', endDrag);
  camTrackEl.addEventListener('pointercancel', endDrag);
}

if (btnCamReset) {
  btnCamReset.addEventListener('click', (e) => {
    e.stopPropagation();
    const norm = potteryScene.resetCameraPitch();
    renderCamRailNorm(norm);
  });
}

// Mağaza Modu (Customer Orders, 3D Ghost Guide, Live Similarity & Delivery Scoring)
const shopModal = document.getElementById('shop-modal');
const shopOrdersList = document.getElementById('shop-orders-list');
const shopTotalStarsEl = document.getElementById('shop-total-stars');
const shopTotalGoldEl = document.getElementById('shop-total-gold');
const btnCloseShop = document.getElementById('btn-close-shop');

const orderHudEl = document.getElementById('order-hud');
const orderHudTitleEl = document.getElementById('order-hud-title');
const orderHudReqsEl = document.getElementById('order-hud-reqs');
const orderHudMatchEl = document.getElementById('order-hud-match');
const btnToggleOrderGuide = document.getElementById('btn-toggle-order-guide');
const btnDeliverOrder = document.getElementById('btn-deliver-order');

const deliveryModal = document.getElementById('delivery-modal');
const deliveryCustomerEl = document.getElementById('delivery-customer');
const deliveryStarsEl = document.getElementById('delivery-stars');
const deliveryQuoteEl = document.getElementById('delivery-quote');
const deliveryFormPctEl = document.getElementById('delivery-form-pct');
const deliveryMatPctEl = document.getElementById('delivery-mat-pct');
const deliveryDetPctEl = document.getElementById('delivery-det-pct');
const deliveryGoldEl = document.getElementById('delivery-gold');
const btnDeliveryRetry = document.getElementById('btn-delivery-retry');
const btnDeliveryBook = document.getElementById('btn-delivery-book');

let activeOrder = null;
let orderGuideOn = true;

function formatOrderReqs(order) {
  const parts = [];
  const clay = CLAY_TYPES[order.clayTypeKey];
  const size = CLAY_PRESETS[order.sizeKey];
  if (size) parts.push(size.label);
  if (clay) parts.push(clay.name);
  if (order.requirePaint) parts.push('Boyalı');
  if (order.requireGloss) parts.push('Cam Sır');
  if (order.requireStamp) parts.push('Damga');
  return parts.join(' · ');
}

function updateLiveOrderSimilarity() {
  if (!activeOrder || !orderHudMatchEl) return;
  const sim = computeFormSimilarity(potteryScene.clay, activeOrder);
  orderHudMatchEl.textContent = `%${sim}`;
  orderHudMatchEl.classList.toggle('is-high', sim >= 78);
}

// Lightweight 5Hz live similarity readout while sculpting an order (zero frame-rate impact)
setInterval(() => {
  if (activeOrder && potteryScene.mode === 'play') {
    updateLiveOrderSimilarity();
  }
}, 200);

function exitShopMode() {
  activeOrder = null;
  potteryScene.clearOrderTarget();
  if (shopModal) shopModal.classList.add('is-hidden');
  if (deliveryModal) deliveryModal.classList.add('is-hidden');
  if (orderHudEl) orderHudEl.classList.add('is-hidden');
  if (btnDeliverOrder) btnDeliverOrder.classList.add('is-hidden');
}

function renderShopOrders() {
  if (!shopOrdersList) return;
  const progress = loadShopProgress();
  const totalStars = getTotalStars(progress);
  const maxStars = SHOP_ORDERS.length * 3;
  if (shopTotalStarsEl) shopTotalStarsEl.textContent = `★ ${totalStars} / ${maxStars}`;
  if (shopTotalGoldEl) shopTotalGoldEl.textContent = `🪙 ${progress.gold}`;

  shopOrdersList.innerHTML = '';
  for (const order of SHOP_ORDERS) {
    const unlocked = isOrderUnlocked(order, progress);
    const earned = progress.completed[order.id] || 0;
    const starsStr = unlocked
      ? '★'.repeat(earned) + '☆'.repeat(3 - earned)
      : '🔒 Kilitli';

    const clay = CLAY_TYPES[order.clayTypeKey];
    const size = CLAY_PRESETS[order.sizeKey];
    const tags = [
      size ? size.label : order.sizeKey,
      clay ? clay.name : '',
      order.requirePaint ? 'Boyalı' : null,
      order.requireGloss ? 'Cam Sır' : null,
      order.requireStamp ? 'Damgalı' : null
    ].filter(Boolean);

    const card = document.createElement('button');
    card.type = 'button';
    card.className = `order-card${unlocked ? '' : ' is-locked'}`;
    card.disabled = !unlocked;
    card.innerHTML = `
      ${buildOrderSilhouetteSvg(order)}
      <div class="order-card__body">
        <div class="order-card__top">
          <span class="order-card__title">${order.index}. ${order.title}</span>
          <span class="order-card__stars">${starsStr}</span>
        </div>
        <div class="order-card__note">${order.customer}: "${order.note}"</div>
        <div class="order-card__tags">
          ${tags.map((t) => `<span class="order-tag">${t}</span>`).join('')}
          <span class="order-tag order-tag--gold">+${order.rewardGold} 🪙</span>
        </div>
      </div>
    `;

    if (unlocked) {
      card.addEventListener('click', () => startShopOrder(order));
    }
    shopOrdersList.appendChild(card);
  }
}

function openShopBook() {
  renderShopOrders();
  if (deliveryModal) deliveryModal.classList.add('is-hidden');
  if (shopModal) shopModal.classList.remove('is-hidden');
}

function startShopOrder(order) {
  activeOrder = order;
  orderGuideOn = true;
  if (shopModal) shopModal.classList.add('is-hidden');
  if (deliveryModal) deliveryModal.classList.add('is-hidden');
  setupOverlay.classList.add('is-hidden');
  showcaseHud.classList.add('is-hidden');
  if (paintHud) paintHud.classList.add('is-hidden');
  stage.classList.remove('is-firing', 'is-showcase', 'is-archive');

  // Reset clay to exact customer size & clay color, then enter wheel throwing with golden 3D guide!
  potteryScene.enterSetupMode();
  potteryScene.clay.setSize(order.sizeKey, false);
  potteryScene.clay.setClayType(order.clayTypeKey, false);
  potteryScene.clay.updateGeometry();
  potteryScene.setOrderTarget(order);
  potteryScene.setOrderGuideVisible(true);

  if (orderHudTitleEl) orderHudTitleEl.textContent = `${order.customer} · ${order.title}`;
  if (orderHudReqsEl) orderHudReqsEl.textContent = formatOrderReqs(order);
  if (btnToggleOrderGuide) {
    btnToggleOrderGuide.classList.add('is-active');
    btnToggleOrderGuide.setAttribute('aria-pressed', 'true');
  }
  if (orderHudEl) orderHudEl.classList.remove('is-hidden');
  hudTopEl.classList.remove('is-hidden');
  if (btnOpenArchive) btnOpenArchive.classList.add('is-hidden');
  if (wheelIndicatorEl && !wheelIndicatorEl.classList.contains('is-dismissed')) {
    wheelIndicatorEl.classList.remove('is-hidden');
  }

  potteryScene.startSession();
  setCamRailVisible(true);
  updateLiveOrderSimilarity();
}

if (btnCloseShop) {
  btnCloseShop.addEventListener('click', () => {
    exitShopMode();
    potteryScene.enterSetupMode();
    stage.classList.remove('is-firing', 'is-showcase', 'is-archive');
    hudTopEl.classList.add('is-hidden');
    showcaseHud.classList.add('is-hidden');
    if (paintHud) paintHud.classList.add('is-hidden');
    if (btnOpenArchive) btnOpenArchive.classList.remove('is-hidden');
    stepClayEl.classList.add('is-hidden');
    stepSizeEl.classList.remove('is-hidden');
    setupOverlay.classList.remove('is-hidden');
    setCamRailVisible(false);
  });
}

if (btnToggleOrderGuide) {
  btnToggleOrderGuide.addEventListener('click', () => {
    orderGuideOn = !orderGuideOn;
    potteryScene.setOrderGuideVisible(orderGuideOn);
    btnToggleOrderGuide.classList.toggle('is-active', orderGuideOn);
    btnToggleOrderGuide.setAttribute('aria-pressed', String(orderGuideOn));
  });
}

if (btnDeliverOrder) {
  btnDeliverOrder.addEventListener('click', () => {
    if (!activeOrder) return;
    const res = evaluateOrderDelivery(potteryScene.clay, activeOrder);
    if (res.passed) {
      recordShopCompletion(activeOrder.id, res.stars, res.goldEarned);
    }
    if (deliveryCustomerEl) {
      deliveryCustomerEl.textContent = `${activeOrder.customer} · ${activeOrder.title}`;
    }
    if (deliveryStarsEl) {
      deliveryStarsEl.textContent = '★'.repeat(res.stars) + '☆'.repeat(3 - res.stars);
    }
    if (deliveryQuoteEl) deliveryQuoteEl.textContent = `"${res.quote}"`;
    if (deliveryFormPctEl) deliveryFormPctEl.textContent = `%${res.formPct}`;
    if (deliveryMatPctEl) deliveryMatPctEl.textContent = `%${res.materialPct}`;
    if (deliveryDetPctEl) deliveryDetPctEl.textContent = `%${res.detailPct}`;
    if (deliveryGoldEl) {
      deliveryGoldEl.textContent = res.goldEarned > 0 ? `+${res.goldEarned} 🪙` : 'Tekrar Dene';
    }
    if (deliveryModal) deliveryModal.classList.remove('is-hidden');
  });
}

if (btnDeliveryRetry) {
  btnDeliveryRetry.addEventListener('click', () => {
    if (activeOrder) {
      startShopOrder(activeOrder);
    }
  });
}

if (btnDeliveryBook) {
  btnDeliveryBook.addEventListener('click', () => {
    openShopBook();
  });
}

// Wire 4 potter's wheel tools (El, Sünger, Sıyırıcı, Oyma)
const toolButtons = document.querySelectorAll('.tool-btn');
toolButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const tool = btn.dataset.tool;
    potteryScene.setTool(tool);
    toolButtons.forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-selected', active);
      b.setAttribute('aria-checked', String(active));
    });
  });
});
