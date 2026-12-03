import type { StoreData } from '../types/store.ts';
import { buildInitialWilayas, DEFAULT_DELIVERY_OFFICES } from './algeriaWilayas.ts';

export function buildInitialStoreData(): StoreData {
  return {
    products: [],
    offices: DEFAULT_DELIVERY_OFFICES,
    wilayas: buildInitialWilayas(),
    municipalityOverrides: [],
    socials: [
      {
        id: 'soc-instagram',
        platform: 'instagram',
        label: 'إنستغرام',
        value: 'bahii_boutique',
        url: 'https://instagram.com/bahii_boutique',
        active: true,
      },
      {
        id: 'soc-whatsapp',
        platform: 'whatsapp',
        label: 'واتساب',
        value: '0557154487',
        url: 'https://wa.me/213557154487',
        active: true,
      },
      {
        id: 'soc-phone',
        platform: 'phone',
        label: 'الهاتف المباشر',
        value: '0557154487',
        url: 'tel:0557154487',
        active: true,
      },
      {
        id: 'soc-facebook',
        platform: 'facebook',
        label: 'فيسبوك',
        value: 'Bahi Boutique',
        url: 'https://facebook.com/bahii_boutique',
        active: true,
      },
      {
        id: 'soc-tiktok',
        platform: 'tiktok',
        label: 'تيك توك',
        value: '@bahii_boutique',
        url: 'https://tiktok.com/@bahii_boutique',
        active: true,
      },
      {
        id: 'soc-address',
        platform: 'address',
        label: 'العنوان',
        value: 'الجزائر — شحن لجميع 69 ولاية',
        url: '',
        active: true,
      },
    ],
    orders: [],
  };
}
