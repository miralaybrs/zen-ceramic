import { CLAY_TYPES } from './clay.js';

const STORAGE_KEY = 'zen_ceramic_shop_v1';

/**
 * Generates an N-point outer radius profile array from a normalized shape function f(t), t in [0..1].
 */
function sampleProfile(fn, count = 56) {
  const arr = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    arr[i] = fn(t);
  }
  return arr;
}

export const SHOP_ORDERS = [
  {
    id: 'order_1_teacup',
    index: 1,
    customer: 'Elif',
    title: 'Sabah Çay Fincanı',
    note: 'Avuca tam oturan, hafif kavisli sıcak bir çay fincanı istiyorum.',
    sizeKey: 'S',
    clayTypeKey: 'clay_01',
    requirePaint: false,
    requireGloss: false,
    requireStamp: false,
    rewardGold: 120,
    targetHeight: 1.32,
    profileFn: (t) => {
      // Gentle tapered Japanese tea cup: narrow foot, soft belly, slightly open rim
      const foot = 0.62;
      const body = Math.sin(Math.pow(t, 0.85) * Math.PI * 0.85) * 0.24;
      const rim = Math.pow(t, 1.4) * 0.22;
      return foot + body + rim;
    }
  },
  {
    id: 'order_2_ramen',
    index: 2,
    customer: 'Mert',
    title: 'Ramen Kasesi',
    note: 'Derin ve geniş ağızlı bir kase olsun, üzerine biraz desen yakışır.',
    sizeKey: 'M',
    clayTypeKey: 'clay_02',
    requirePaint: true,
    requireGloss: false,
    requireStamp: false,
    rewardGold: 180,
    targetHeight: 1.42,
    profileFn: (t) => {
      // Classic ramen bowl: compact foot flaring smoothly out to a wide generous rim
      const foot = 0.68;
      const flare = Math.pow(t, 0.72) * 0.88;
      const curve = Math.sin(t * Math.PI) * 0.14;
      return foot + flare + curve;
    }
  },
  {
    id: 'order_3_vase',
    index: 3,
    customer: 'Selin',
    title: 'Rustik Terakota Vazo',
    note: 'Dolgun gövdeli, ince boyunlu terakota bir vazo ve parlak cam sır harika olur.',
    sizeKey: 'M',
    clayTypeKey: 'clay_03',
    requirePaint: false,
    requireGloss: true,
    requireStamp: false,
    rewardGold: 240,
    targetHeight: 2.55,
    profileFn: (t) => {
      // Classic bulbous vase with slender neck and subtle flared lip
      const base = 0.76;
      const belly = Math.sin(Math.pow(t, 0.9) * Math.PI) * 0.62;
      const neckPinch = Math.exp(-Math.pow((t - 0.82) / 0.14, 2)) * 0.44;
      const lipFlare = Math.pow(Math.max(0, (t - 0.85) / 0.15), 1.6) * 0.24;
      return Math.max(0.42, base + belly - neckPinch + lipFlare);
    }
  },
  {
    id: 'order_4_blackmug',
    index: 4,
    customer: 'Kerem',
    title: 'Minimalist Siyah Kupa',
    note: 'Sade, dik duvarlı siyah seramik kupa — parlak cam sırlı olsun lütfen.',
    sizeKey: 'S',
    clayTypeKey: 'clay_05',
    requirePaint: false,
    requireGloss: true,
    requireStamp: false,
    rewardGold: 280,
    targetHeight: 1.68,
    profileFn: (t) => {
      // Clean minimalist cylindrical mug with subtle foot tuck
      const r = 0.84 + Math.sin(t * Math.PI) * 0.04;
      const foot = Math.pow(Math.max(0, (0.12 - t) / 0.12), 2) * 0.07;
      return r - foot;
    }
  },
  {
    id: 'order_5_plate',
    index: 5,
    customer: 'Deniz',
    title: 'Geniş Servis Tabağı',
    note: 'Masamın ortasına koyacağım yayvan, basık ve boyalı geniş bir servis tabağı.',
    sizeKey: 'L',
    clayTypeKey: 'clay_01',
    requirePaint: true,
    requireGloss: true,
    requireStamp: false,
    rewardGold: 340,
    targetHeight: 0.68,
    profileFn: (t) => {
      // Wide low artisan serving plate / platter
      const foot = 0.98;
      const splay = Math.pow(t, 0.58) * 0.96;
      return foot + splay;
    }
  },
  {
    id: 'order_6_amphora',
    index: 6,
    customer: 'Usta Leyla',
    title: 'Antik Amfora',
    note: 'Atölye vitrinim için kıvrımlı büyük bir amfora: boyalı, sırlı ve altında mutlaka sanatçı damgan olsun!',
    sizeKey: 'L',
    clayTypeKey: 'clay_04',
    requirePaint: true,
    requireGloss: true,
    requireStamp: true,
    rewardGold: 500,
    targetHeight: 3.15,
    profileFn: (t) => {
      // Tall sculptural amphora: narrow foot, high proud shoulder, slim neck, graceful flared lip
      const foot = 0.66;
      const shoulder = Math.exp(-Math.pow((t - 0.52) / 0.28, 2)) * 0.88;
      const neck = Math.exp(-Math.pow((t - 0.82) / 0.12, 2)) * 0.48;
      const lip = Math.pow(Math.max(0, (t - 0.86) / 0.14), 1.5) * 0.34;
      return Math.max(0.46, foot + shoulder - neck + lip);
    }
  }
];

export function getOrderTargetProfile(order, count = 56) {
  return sampleProfile(order.profileFn, count);
}

/**
 * Computes real-time 0..100% shape similarity between the user's clay pot and the customer's target silhouette.
 */
export function computeFormSimilarity(clayPot, order) {
  if (!clayPot || !order) return 0;
  const n = clayPot.profileCount;
  const targetRadii = getOrderTargetProfile(order, n);

  // 1. Height accuracy (0..1)
  const hDiff = Math.abs(clayPot.height - order.targetHeight);
  const hTol = Math.max(0.42, order.targetHeight * 0.36);
  const heightScore = Math.max(0, 1 - hDiff / (hTol * 2.1));

  // 2. Radial profile curve accuracy (MAE across all profile samples)
  let rErrSum = 0;
  for (let i = 0; i < n; i++) {
    rErrSum += Math.abs(clayPot.radii[i] - targetRadii[i]);
  }
  const meanRErr = rErrSum / n;
  const profileScore = Math.max(0, 1 - meanRErr / 0.62);

  // 3. Encourage opening the hollow center slightly (vessels shouldn't stay completely solid lumps)
  const openBonus = 0.86 + 0.14 * Math.min(1, clayPot.openProgress * 1.4);

  const combined = (profileScore * 0.66 + heightScore * 0.34) * openBonus;
  return Math.round(Math.max(0, Math.min(100, combined * 100)));
}

/**
 * Full customer delivery evaluation:
 * - Form match: 60%
 * - Size & Clay choice: 20%
 * - Paint / Gloss Glaze / Artist Stamp requirements: 20%
 */
export function evaluateOrderDelivery(clayPot, order) {
  const formPct = computeFormSimilarity(clayPot, order);

  const sizeOk = clayPot.sizeKey === order.sizeKey;
  const clayOk = clayPot.clayTypeKey === order.clayTypeKey;
  const materialPct = (sizeOk ? 50 : 15) + (clayOk ? 50 : 15);

  const checks = [];
  if (order.requirePaint) checks.push(clayPot.hasPaint);
  if (order.requireGloss) checks.push(clayPot.glazeMode === 'gloss');
  if (order.requireStamp) checks.push(Boolean(clayPot.stampInfo && clayPot.stampInfo.text));

  let detailPct = 100;
  if (checks.length > 0) {
    const passed = checks.filter(Boolean).length;
    detailPct = Math.round((passed / checks.length) * 100);
  } else {
    // Bonus appreciation for extra craft even when not strictly required
    detailPct = clayPot.hasPaint || clayPot.glazeMode === 'gloss' || clayPot.stampInfo ? 100 : 88;
  }

  const totalScore = Math.round(formPct * 0.6 + materialPct * 0.2 + detailPct * 0.2);

  let stars = 1;
  if (totalScore >= 84) stars = 3;
  else if (totalScore >= 66) stars = 2;
  else if (totalScore < 42) stars = 0;

  const goldEarned =
    stars === 3
      ? order.rewardGold
      : stars === 2
        ? Math.round(order.rewardGold * 0.72)
        : stars === 1
          ? Math.round(order.rewardGold * 0.45)
          : 0;

  let quote = 'Biraz daha rehbere yakın şekillendirebilirsen harika olacak!';
  if (stars === 3) {
    quote = 'Muhteşem işçilik! Tam hayal ettiğim gibi olmuş, ellerine sağlık!';
  } else if (stars === 2) {
    quote = 'Çok beğendim, zarif bir parça olmuş. Eline sağlık!';
  } else if (stars === 1) {
    quote = 'Güzel bir başlangıç, ama istediğim detaylara biraz daha yaklaşabilir.';
  }

  return {
    formPct,
    materialPct,
    detailPct,
    totalScore,
    stars,
    goldEarned,
    quote,
    passed: stars >= 1
  };
}

/**
 * Generates a crisp inline SVG silhouette preview for an order card.
 */
export function buildOrderSilhouetteSvg(order) {
  const samples = 24;
  const radii = getOrderTargetProfile(order, samples);
  const maxR = Math.max(1.5, ...radii);
  const h = order.targetHeight;
  const scale = Math.min(30 / maxR, 58 / Math.max(h, 0.8));
  const cx = 40;
  const baseY = 68;

  const rightPts = [];
  const leftPts = [];
  for (let i = 0; i < samples; i++) {
    const t = i / (samples - 1);
    const xOff = radii[i] * scale;
    const y = baseY - t * h * scale;
    rightPts.push(`${(cx + xOff).toFixed(1)},${y.toFixed(1)}`);
    leftPts.unshift(`${(cx - xOff).toFixed(1)},${y.toFixed(1)}`);
  }

  const pts = [...rightPts, ...leftPts].join(' ');
  const clay = CLAY_TYPES[order.clayTypeKey] || CLAY_TYPES.clay_02;
  const fillHex = `#${clay.dryTint.toString(16).padStart(6, '0')}`;

  return `<svg viewBox="0 0 80 76" class="order-card__svg" aria-hidden="true">
    <ellipse cx="${cx}" cy="${baseY + 2}" rx="${(radii[0] * scale * 0.95).toFixed(1)}" ry="3" fill="rgba(54,32,12,0.22)" />
    <polygon points="${pts}" fill="${fillHex}" stroke="rgba(68,42,14,0.68)" stroke-width="2" stroke-linejoin="round" />
  </svg>`;
}

export function loadShopProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { gold: 0, completed: {} };
    const parsed = JSON.parse(raw);
    return {
      gold: Number(parsed.gold) || 0,
      completed: parsed.completed && typeof parsed.completed === 'object' ? parsed.completed : {}
    };
  } catch (_) {
    return { gold: 0, completed: {} };
  }
}

export function recordShopCompletion(orderId, stars, goldEarned) {
  const prog = loadShopProgress();
  const prevStars = prog.completed[orderId] || 0;
  if (stars > prevStars) {
    prog.completed[orderId] = stars;
  }
  prog.gold += goldEarned;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prog));
  } catch (_) {}
  return prog;
}

export function isOrderUnlocked(order, progress) {
  if (order.index === 1) return true;
  const prevOrder = SHOP_ORDERS.find((o) => o.index === order.index - 1);
  if (!prevOrder) return true;
  return (progress.completed[prevOrder.id] || 0) >= 1;
}

export function getTotalStars(progress) {
  return Object.values(progress.completed || {}).reduce((acc, v) => acc + (Number(v) || 0), 0);
}
