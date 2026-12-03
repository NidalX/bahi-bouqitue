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

export function isWilayaAvailableForOffice(
  wilaya: WilayaData | undefined,
  officeId: string
): boolean {
  if (!wilaya || !officeId) return false;
  const rate = wilaya.rates?.[officeId];
  return rate ? rate.available !== false : true;
}

export function resolveDeliveryFee(params: {
  wilaya: WilayaData | undefined;
  municipality: string;
  officeId: string;
  deliveryType: DeliveryType;
  overrides: MunicipalityOverride[];
}): { fee: number; isOverride: boolean; available: boolean } {
  const { wilaya, municipality, officeId, deliveryType, overrides } = params;
  if (!wilaya || !officeId) {
    return { fee: 0, isOverride: false, available: false };
  }

  const rate = wilaya.rates?.[officeId];
  if (rate && rate.available === false) {
    return { fee: 0, isOverride: false, available: false };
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
    };
  }

  if (!rate) {
    return { fee: 0, isOverride: false, available: true };
  }

  return {
    fee: deliveryType === 'home' ? rate.homePrice : rate.deskPrice,
    isOverride: false,
    available: true,
  };
}
