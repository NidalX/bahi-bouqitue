import type { DeliveryOffice, DeliveryType, MunicipalityOverride, OfficeRate, Product, SizeKey, WilayaData } from '../types/store.ts';

const ORDER_COOLDOWN_KEY = 'bahi_boutique_last_order_ts';
const ORDER_COOLDOWN_MS = 15_000;

export function formatDzd(amount: number): string {
  return `${Math.round(amount).toLocaleString('fr-DZ')} د.ج`;
}

function findColorStockMap(
  product: Product,
  color?: string
): Record<SizeKey, number> | undefined {
  if (!color || !product.colorStocks || typeof product.colorStocks !== 'object') {
    return undefined;
  }
  if (color in product.colorStocks) {
    return product.colorStocks[color];
  }
  const trimmed = color.trim();
  if (!trimmed) return undefined;
  const keys = Object.keys(product.colorStocks);
  const exactTrim = keys.find((k) => k.trim() === trimmed);
  if (exactTrim) return product.colorStocks[exactTrim];
  const collapsed = trimmed.replace(/\s+/g, ' ');
  const collapsedMatch = keys.find((k) => k.replace(/\s+/g, ' ').trim() === collapsed);
  if (collapsedMatch) return product.colorStocks[collapsedMatch];
  const noSpace = trimmed.replace(/\s+/g, '');
  const noSpaceMatch = keys.find((k) => k.replace(/\s+/g, '') === noSpace);
  return noSpaceMatch ? product.colorStocks[noSpaceMatch] : undefined;
}

export function getTotalProductStock(product: Product): number {
  const colors = (product.colors || []).map((c) => c.trim()).filter(Boolean);
  if (colors.length > 0 && product.colorStocks && Object.keys(product.colorStocks).length > 0) {
    const hasMatchingColor = colors.some((c) => Boolean(findColorStockMap(product, c)));
    if (hasMatchingColor) {
      return colors.reduce((sum, c) => {
        const m = findColorStockMap(product, c);
        if (!m) return sum;
        return (
          sum +
          Math.max(0, Number(m.S ?? 0)) +
          Math.max(0, Number(m.M ?? 0)) +
          Math.max(0, Number(m.L ?? 0)) +
          Math.max(0, Number(m.XL ?? 0)) +
          Math.max(0, Number(m.XXL ?? 0))
        );
      }, 0);
    }
  }
  return (
    Math.max(0, Number(product.stock?.S ?? 0)) +
    Math.max(0, Number(product.stock?.M ?? 0)) +
    Math.max(0, Number(product.stock?.L ?? 0)) +
    Math.max(0, Number(product.stock?.XL ?? 0)) +
    Math.max(0, Number(product.stock?.XXL ?? 0))
  );
}

export function getProductColorTotalStock(product: Product, color: string): number {
  const colorMap = findColorStockMap(product, color);
  if (colorMap) {
    return (
      Math.max(0, Number(colorMap.S ?? 0)) +
      Math.max(0, Number(colorMap.M ?? 0)) +
      Math.max(0, Number(colorMap.L ?? 0)) +
      Math.max(0, Number(colorMap.XL ?? 0)) +
      Math.max(0, Number(colorMap.XXL ?? 0))
    );
  }
  return getTotalProductStock(product);
}

export function getProductSizeStock(product: Product, size: SizeKey, color?: string): number {
  const colorMap = findColorStockMap(product, color);
  if (colorMap) {
    return Math.max(0, Number(colorMap[size] ?? 0));
  }
  return Math.max(0, Number(product.stock?.[size] ?? 0));
}

export function getFirstAvailableSize(product: Product, color?: string): SizeKey {
  const order: SizeKey[] = ['M', 'L', 'S', 'XL', 'XXL'];
  for (const s of order) {
    if (getProductSizeStock(product, s, color) > 0) return s;
  }
  return 'M';
}

export function normalizeOfficeRate(rate?: Partial<OfficeRate>): OfficeRate {
  const homePrice = Math.max(0, Math.round(Number(rate?.homePrice ?? 0)));
  const deskPrice = Math.max(0, Math.round(Number(rate?.deskPrice ?? 0)));
  const homeAvailable = homePrice > 0;
  const deskAvailable = deskPrice > 0;
  return {
    homePrice,
    deskPrice,
    available: homeAvailable || deskAvailable,
    homeAvailable,
    deskAvailable,
  };
}

export function getWilayaDeliveryAvailability(
  wilaya: WilayaData | undefined,
  officeId: string,
  overrides?: MunicipalityOverride[]
): { anyAvailable: boolean; homeAvailable: boolean; deskAvailable: boolean } {
  if (!wilaya || !officeId) {
    return { anyAvailable: false, homeAvailable: false, deskAvailable: false };
  }
  const rate = wilaya.rates?.[officeId];
  const baseHomeAvailable = Boolean(
    rate &&
      rate.available !== false &&
      rate.homeAvailable !== false &&
      typeof rate.homePrice === 'number' &&
      rate.homePrice > 0
  );
  const overrideHomeAvailable = Boolean(
    overrides?.some(
      (o) => o.wilayaCode === wilaya.code && o.officeId === officeId && o.homePrice > 0
    )
  );
  const wilayaAllowsDesk = Boolean(
    rate &&
      rate.available !== false &&
      rate.deskAvailable !== false &&
      typeof rate.deskPrice === 'number' &&
      rate.deskPrice > 0
  );
  const deskAvailable =
    wilayaAllowsDesk &&
    Boolean(
      overrides?.some(
        (o) => o.wilayaCode === wilaya.code && o.officeId === officeId && o.deskPrice > 0
      )
    );
  const homeAvailable = baseHomeAvailable || overrideHomeAvailable;
  return {
    anyAvailable: homeAvailable || deskAvailable,
    homeAvailable,
    deskAvailable,
  };
}

export function resolveDeliveryFee(params: {
  wilaya: WilayaData | undefined;
  municipality: string;
  officeId: string;
  deliveryType: DeliveryType;
  overrides: MunicipalityOverride[];
}): { fee: number; isOverride: boolean; available: boolean; anyAvailable: boolean } {
  const { wilaya, municipality, officeId, deliveryType, overrides } = params;
  if (!wilaya || !officeId) {
    return { fee: 0, isOverride: false, available: false, anyAvailable: false };
  }

  const rate = wilaya.rates?.[officeId];
  const baseHomeAvailable = Boolean(
    rate &&
      rate.available !== false &&
      rate.homeAvailable !== false &&
      typeof rate.homePrice === 'number' &&
      rate.homePrice > 0
  );
  const baseHomeFee = baseHomeAvailable ? Math.max(0, rate!.homePrice) : 0;

  const normalizedMunicipality = municipality.trim();
  const override = overrides.find(
    (item) =>
      item.wilayaCode === wilaya.code &&
      item.officeId === officeId &&
      item.municipalityName.trim() === normalizedMunicipality
  );

  const homeFee = override ? Math.max(0, override.homePrice) : baseHomeFee;
  const homeAvailable = homeFee > 0;
  const isHomeOverride = Boolean(override && override.homePrice !== baseHomeFee);

  const wilayaAllowsDesk = Boolean(
    rate &&
      rate.available !== false &&
      rate.deskAvailable !== false &&
      typeof rate.deskPrice === 'number' &&
      rate.deskPrice > 0
  );

  // Desk delivery is ONLY available when the wilaya enables desk mode AND the municipality was explicitly added with deskPrice > 0
  const deskFee =
    wilayaAllowsDesk && override && override.deskPrice > 0 ? Math.max(0, override.deskPrice) : 0;
  const deskAvailable = deskFee > 0;

  const anyAvailable = homeAvailable || deskAvailable;

  if (deliveryType === 'home') {
    return {
      fee: homeAvailable ? homeFee : 0,
      isOverride: isHomeOverride,
      available: homeAvailable,
      anyAvailable,
    };
  }

  return {
    fee: deskAvailable ? deskFee : 0,
    isOverride: deskAvailable,
    available: deskAvailable,
    anyAvailable,
  };
}

export interface AvailableOfficeOption {
  office: DeliveryOffice;
  homeAvailable: boolean;
  deskAvailable: boolean;
  anyAvailable: boolean;
  homeFee: number;
  deskFee: number;
  isOverride: boolean;
}

export function getAvailableOfficesForLocation(params: {
  wilaya: WilayaData | undefined;
  municipality: string;
  offices: DeliveryOffice[];
  overrides: MunicipalityOverride[];
}): AvailableOfficeOption[] {
  const { wilaya, municipality, offices, overrides } = params;
  if (!wilaya) return [];

  const results: AvailableOfficeOption[] = [];
  for (const office of offices) {
    if (!office.active) continue;
    const home = resolveDeliveryFee({
      wilaya,
      municipality,
      officeId: office.id,
      deliveryType: 'home',
      overrides,
    });
    const desk = resolveDeliveryFee({
      wilaya,
      municipality,
      officeId: office.id,
      deliveryType: 'desk',
      overrides,
    });
    const anyAvailable = home.available || desk.available;
    if (!anyAvailable) continue;
    results.push({
      office,
      homeAvailable: home.available,
      deskAvailable: desk.available,
      anyAvailable,
      homeFee: home.fee,
      deskFee: desk.fee,
      isOverride: home.isOverride || desk.isOverride,
    });
  }
  return results;
}

export function doesWilayaHaveAnyDelivery(params: {
  wilaya: WilayaData | undefined;
  offices: DeliveryOffice[];
  overrides?: MunicipalityOverride[];
}): { anyAvailable: boolean; homeAvailable: boolean; deskAvailable: boolean } {
  const { wilaya, offices, overrides } = params;
  if (!wilaya) {
    return { anyAvailable: false, homeAvailable: false, deskAvailable: false };
  }
  const activeOfficeIds = new Set(offices.filter((o) => o.active).map((o) => o.id));
  let homeAvailable = false;
  let deskAvailable = false;

  for (const officeId of activeOfficeIds) {
    const avail = getWilayaDeliveryAvailability(wilaya, officeId, overrides);
    if (avail.homeAvailable) homeAvailable = true;
    if (avail.deskAvailable) deskAvailable = true;
  }

  return {
    anyAvailable: homeAvailable || deskAvailable,
    homeAvailable,
    deskAvailable,
  };
}

export function normalizeAlgerianPhone(raw: string): string {
  const digits = String(raw || '').replace(/[^\d+]/g, '');
  if (digits.startsWith('+213')) {
    return `0${digits.slice(4)}`;
  }
  if (digits.startsWith('00213')) {
    return `0${digits.slice(5)}`;
  }
  return digits.replace(/\+/g, '');
}

export function isValidAlgerianMobile(phone: string): boolean {
  const normalized = normalizeAlgerianPhone(phone);
  return /^0[567]\d{8}$/.test(normalized);
}

export function getOrderCooldownRemainingSeconds(): number {
  try {
    const raw = localStorage.getItem(ORDER_COOLDOWN_KEY);
    if (!raw) return 0;
    const lastTs = Number(raw);
    if (!Number.isFinite(lastTs)) return 0;
    const elapsed = Date.now() - lastTs;
    if (elapsed >= ORDER_COOLDOWN_MS) return 0;
    return Math.ceil((ORDER_COOLDOWN_MS - elapsed) / 1000);
  } catch {
    return 0;
  }
}

export function recordOrderSubmissionTimestamp(): void {
  try {
    localStorage.setItem(ORDER_COOLDOWN_KEY, String(Date.now()));
  } catch {
    // Ignore storage errors
  }
}
