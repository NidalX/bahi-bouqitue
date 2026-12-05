import type { DeliveryType, MunicipalityOverride, Product, SizeKey, WilayaData } from '../types/store.ts';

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

export function getFirstAvailableSize(product: Product): SizeKey {
  const order: SizeKey[] = ['M', 'L', 'S', 'XL', 'XXL'];
  for (const s of order) {
    if ((product.stock?.[s] ?? 0) > 0) return s;
  }
  return 'M';
}

export function resolveDeliveryFee(params: {
  wilaya: WilayaData | undefined;
  municipality: string;
  officeId: string;
  deliveryType: DeliveryType;
  overrides: MunicipalityOverride[];
}): { fee: number; isOverride: boolean } {
  const { wilaya, municipality, officeId, deliveryType, overrides } = params;
  if (!wilaya || !officeId) {
    return { fee: 0, isOverride: false };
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
    };
  }

  const rate = wilaya.rates[officeId];
  if (!rate) {
    return { fee: 0, isOverride: false };
  }

  return {
    fee: deliveryType === 'home' ? rate.homePrice : rate.deskPrice,
    isOverride: false,
  };
}
