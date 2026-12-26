import { CLAY_TYPES } from './clay.js';

const STORAGE_KEY = 'zen_ceramic_archive_v1';

/**
 * Infers a natural Turkish ceramic piece name from its sculpted proportions & clay type.
 */
export function inferPieceName(state) {
  const clayName = (CLAY_TYPES[state.clayTypeKey] && CLAY_TYPES[state.clayTypeKey].name) || 'Kil';
  const h = state.height || 2.0;
  const radii = state.radii || [];
  const maxR = radii.length ? Math.max(...radii) : 1.0;
  const topR = radii.length ? radii[radii.length - 1] : 1.0;
  const aspect = h / Math.max(0.2, maxR * 2);

  let form = 'Çömlek';
  if (h <= 0.62 && maxR >= 1.2) {
    form = 'Tabak';
  } else if (aspect < 0.58 && topR >= maxR * 0.85) {
    form = 'Kase';
  } else if (aspect > 1.05 && topR < maxR * 0.82) {
    form = 'Vazo';
  } else if (state.sizeKey === 'S' && h < 1.55) {
    form = 'Fincan';
  } else if (topR >= maxR * 0.9 && aspect >= 0.6 && aspect <= 1.05) {
    form = 'Kupa';
  }

  return `${clayName} ${form}`;
}

export function loadArchive() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

export function saveToArchive(pieceData, thumbDataUrl) {
  const list = loadArchive();
  const now = new Date();
  const dateStr = now.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });

  const item = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: inferPieceName(pieceData),
    createdAt: dateStr,
    sizeKey: pieceData.sizeKey,
    clayTypeKey: pieceData.clayTypeKey,
    height: Number(pieceData.height.toFixed(4)),
    openProgress: Number((pieceData.openProgress ?? 1).toFixed(3)),
    radii: Array.from(pieceData.radii, (r) => Number(r.toFixed(4))),
    glazeMode: pieceData.glazeMode || 'matte',
    paintData: pieceData.paintData || null,
    stampInfo: pieceData.stampInfo || null,
    thumb: thumbDataUrl
  };

  list.unshift(item);
  // Keep up to 36 pieces safely within localStorage quota
  if (list.length > 36) list.length = 36;

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch (_) {
    // If quota exceeded, trim oldest entries and retry once
    list.length = Math.min(list.length, 15);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (_) {}
  }

  return item;
}

export function deleteFromArchive(id) {
  const list = loadArchive().filter((item) => item.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch (_) {}
  return list;
}
