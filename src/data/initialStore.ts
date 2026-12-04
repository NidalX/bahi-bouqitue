import type { StoreData } from '../types/store.ts';
import { buildInitialWilayas, DEFAULT_DELIVERY_OFFICES } from './algeriaWilayas.ts';
import { DEFAULT_SOCIALS } from './storeDefaults.ts';

export function buildInitialStoreData(): StoreData {
  return {
    products: [],
    offices: DEFAULT_DELIVERY_OFFICES,
    wilayas: buildInitialWilayas(),
    municipalityOverrides: [],
    socials: DEFAULT_SOCIALS,
    orders: [],
  };
}
