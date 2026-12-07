import { buildInitialWilayas } from '../data/algeriaWilayas';
import type {
  DeliveryCatalogBundle,
  DeliveryOffice,
  MunicipalityOverride,
  OfficeRate,
  WilayaData,
} from '../types/store';

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function buildCompactDeliveryBundle(params: {
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
}): DeliveryCatalogBundle {
  const defaults = buildInitialWilayas();
  const defaultByCode = new Map(defaults.map((w) => [w.code, w]));

  const wilayaRates: Record<string, Record<string, OfficeRate>> = {};
  const customMunicipalities: Record<string, string[]> = {};

  for (const w of params.wilayas) {
    const cleanRates: Record<string, OfficeRate> = {};
    for (const [officeId, rate] of Object.entries(w.rates || {})) {
      cleanRates[officeId] = {
        homePrice: Math.max(0, Math.round(Number(rate?.homePrice ?? 0))),
        deskPrice: Math.max(0, Math.round(Number(rate?.deskPrice ?? 0))),
      };
    }
    wilayaRates[w.code] = cleanRates;

    const base = defaultByCode.get(w.code);
    const munis = Array.isArray(w.municipalities)
      ? w.municipalities.map((m) => String(m || '').trim()).filter(Boolean)
      : [];
    if (!base || !arraysEqual(munis, base.municipalities)) {
      customMunicipalities[w.code] = munis.slice(0, 120);
    }
  }

  return {
    offices: params.offices.map((off) => ({
      id: String(off.id),
      name: String(off.name || '').slice(0, 120),
      active: Boolean(off.active),
      note: String(off.note || '').slice(0, 300),
    })),
    municipalityOverrides: params.municipalityOverrides.map((ov) => ({
      id: String(ov.id),
      wilayaCode: String(ov.wilayaCode),
      municipalityName: String(ov.municipalityName || '').slice(0, 100),
      officeId: String(ov.officeId),
      homePrice: Math.max(0, Math.round(Number(ov.homePrice ?? 0))),
      deskPrice: Math.max(0, Math.round(Number(ov.deskPrice ?? 0))),
    })),
    wilayaRates,
    ...(Object.keys(customMunicipalities).length > 0 ? { customMunicipalities } : {}),
    updatedAt: new Date().toISOString(),
  };
}

export function hydrateWilayasFromBundle(bundle: DeliveryCatalogBundle): WilayaData[] {
  const defaults = buildInitialWilayas();
  return defaults.map((base) => {
    const bundleRates = bundle.wilayaRates?.[base.code];
    const customMunis = bundle.customMunicipalities?.[base.code];
    return {
      ...base,
      municipalities:
        Array.isArray(customMunis) && customMunis.length > 0 ? customMunis : base.municipalities,
      rates: bundleRates && Object.keys(bundleRates).length > 0 ? bundleRates : base.rates,
    };
  });
}
