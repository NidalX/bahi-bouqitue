import type {
  ColorStockMap,
  DeliveryType,
  MunicipalityOverride,
  Product,
  SizeKey,
  WilayaData,
} from '../types/store.ts';
import { SIZES } from '../types/store.ts';

export function formatDzd(amount: number): string {
  return `${Math.round(amount).toLocaleString('fr-DZ')} د.ج`;
}

export const ORDER_COOLDOWN_MS = 45_000;
export const LAST_ORDER_AT_STORAGE_KEY = 'bahi_boutique_last_order_at';

export function normalizeAlgerianPhone(raw: string): string {
  const ascii = String(raw || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  let cleaned = ascii.replace(/[\s\-().\/]/g, '');
  if (cleaned.startsWith('+213')) {
    cleaned = `0${cleaned.slice(4)}`;
  } else if (cleaned.startsWith('00213')) {
    cleaned = `0${cleaned.slice(5)}`;
  } else if (cleaned.startsWith('213') && cleaned.length === 12) {
    cleaned = `0${cleaned.slice(3)}`;
  }
  return cleaned;
}

export function isValidAlgerianMobile(phone: string): boolean {
  return /^0[567][0-9]{8}$/.test(phone);
}

export function getOrderCooldownRemainingSeconds(now = Date.now()): number {
  try {
    const raw = localStorage.getItem(LAST_ORDER_AT_STORAGE_KEY);
    if (!raw) return 0;
    const lastAt = Number(raw);
    if (!Number.isFinite(lastAt) || lastAt <= 0 || lastAt > now) return 0;
    const elapsed = now - lastAt;
    if (elapsed >= ORDER_COOLDOWN_MS) return 0;
    return Math.ceil((ORDER_COOLDOWN_MS - elapsed) / 1000);
  } catch {
    return 0;
  }
}

export function recordOrderSubmissionTimestamp(now = Date.now()): void {
  try {
    localStorage.setItem(LAST_ORDER_AT_STORAGE_KEY, String(now));
  } catch {
    // Ignore storage quota or privacy mode errors
  }
}

export function getTotalProductStock(product: Product): number {
  return (
    (product.stock?.S ?? 0) +
    (product.stock?.M ?? 0) +
    (product.stock?.L ?? 0) +
    (product.stock?.XL ?? 0) +
    (product.stock?.XXL ?? 0)
  );
}

export function getProductSizeStock(product: Product, size: SizeKey, color?: string): number {
  const cleanColor = color?.trim();
  if (cleanColor && product.colorStocks && product.colorStocks[cleanColor]) {
    return Math.max(0, product.colorStocks[cleanColor][size] ?? 0);
  }
  return Math.max(0, product.stock?.[size] ?? 0);
}

export function getProductColorTotalStock(product: Product, color: string): number {
  const cleanColor = color.trim();
  if (cleanColor && product.colorStocks && product.colorStocks[cleanColor]) {
    const cs = product.colorStocks[cleanColor];
    return SIZES.reduce((sum, s) => sum + Math.max(0, cs[s] ?? 0), 0);
  }
  return getTotalProductStock(product);
}

export function computeTotalStockFromColorStocks(
  colorStocks: ColorStockMap,
  colors: string[]
): Record<SizeKey, number> {
  const totals: Record<SizeKey, number> = { S: 0, M: 0, L: 0, XL: 0, XXL: 0 };
  for (const clr of colors) {
    const entry = colorStocks[clr];
    if (!entry) continue;
    for (const s of SIZES) {
      totals[s] += Math.max(0, Math.round(Number(entry[s] ?? 0)));
    }
  }
  return totals;
}

export function getFirstAvailableSize(product: Product, color?: string): SizeKey {
  const order: SizeKey[] = ['M', 'L', 'S', 'XL', 'XXL'];
  for (const s of order) {
    if (getProductSizeStock(product, s, color) > 0) return s;
  }
  return 'M';
}

export function getWilayaDeliveryAvailability(
  wilaya: WilayaData | undefined,
  officeId: string
): { anyAvailable: boolean; homeAvailable: boolean; deskAvailable: boolean } {
  if (!wilaya || !officeId) {
    return { anyAvailable: false, homeAvailable: false, deskAvailable: false };
  }
  const rate = wilaya.rates?.[officeId];
  if (!rate) {
    return { anyAvailable: true, homeAvailable: true, deskAvailable: true };
  }
  if (rate.available === false) {
    return { anyAvailable: false, homeAvailable: false, deskAvailable: false };
  }
  const homeAvailable = rate.homeAvailable !== false;
  const deskAvailable = rate.deskAvailable !== false;
  return {
    anyAvailable: homeAvailable || deskAvailable,
    homeAvailable,
    deskAvailable,
  };
}

export function isWilayaAvailableForOffice(
  wilaya: WilayaData | undefined,
  officeId: string
): boolean {
  return getWilayaDeliveryAvailability(wilaya, officeId).anyAvailable;
}

export function resolveDeliveryFee(params: {
  wilaya: WilayaData | undefined;
  municipality: string;
  officeId: string;
  deliveryType: DeliveryType;
  overrides: MunicipalityOverride[];
}): {
  fee: number;
  isOverride: boolean;
  available: boolean;
  homeAvailable: boolean;
  deskAvailable: boolean;
  anyAvailable: boolean;
} {
  const { wilaya, municipality, officeId, deliveryType, overrides } = params;
  const { anyAvailable, homeAvailable, deskAvailable } = getWilayaDeliveryAvailability(
    wilaya,
    officeId
  );

  if (!wilaya || !officeId || !anyAvailable) {
    return {
      fee: 0,
      isOverride: false,
      available: false,
      homeAvailable: false,
      deskAvailable: false,
      anyAvailable: false,
    };
  }

  const modeAvailable = deliveryType === 'home' ? homeAvailable : deskAvailable;
  if (!modeAvailable) {
    return {
      fee: 0,
      isOverride: false,
      available: false,
      homeAvailable,
      deskAvailable,
      anyAvailable,
    };
  }

  const normalizedMunicipality = municipality.trim();
  const override = overrides.find(
    (item) =>
      item.wilayaCode === wilaya.code &&
      item.officeId === officeId &&
      item.municipalityName.trim() === normalizedMunicipality
  );

  if (override) {
    return {
      fee: deliveryType === 'home' ? override.homePrice : override.deskPrice,
      isOverride: true,
      available: true,
      homeAvailable,
      deskAvailable,
      anyAvailable,
    };
  }

  const rate = wilaya.rates?.[officeId];
  if (!rate) {
    return {
      fee: 0,
      isOverride: false,
      available: true,
      homeAvailable,
      deskAvailable,
      anyAvailable,
    };
  }

  return {
    fee: deliveryType === 'home' ? rate.homePrice : rate.deskPrice,
    isOverride: false,
    available: true,
    homeAvailable,
    deskAvailable,
    anyAvailable,
  };
}
