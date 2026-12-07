export type SizeKey = 'S' | 'M' | 'L' | 'XL' | 'XXL';

export const SIZES: SizeKey[] = ['S', 'M', 'L', 'XL', 'XXL'];

export interface Product {
  id: string;
  name: string;
  category: string;
  price: number;
  description: string;
  image: string;
  galleryImages?: string[];
  colors?: string[];
  colorStocks?: Record<string, Record<SizeKey, number>>;
  stock: Record<SizeKey, number>;
  published?: boolean;
  featured?: boolean;
  updatedAt?: string;
}

export interface CartItem {
  productId: string;
  size: SizeKey;
  color?: string;
  quantity: number;
}

export interface DeliveryOffice {
  id: string;
  name: string;
  active: boolean;
  note: string;
}

export interface OfficeRate {
  homePrice: number;
  deskPrice: number;
  available?: boolean;
  homeAvailable?: boolean;
  deskAvailable?: boolean;
}

export type WilayaRegion = 'north' | 'highlands' | 'south' | 'far_south';

export interface WilayaData {
  code: string;
  nameAr: string;
  nameFr: string;
  region: WilayaRegion;
  municipalities: string[];
  rates: Record<string, OfficeRate>;
}

export interface MunicipalityOverride {
  id: string;
  wilayaCode: string;
  municipalityName: string;
  officeId: string;
  homePrice: number;
  deskPrice: number;
}

export type SocialPlatform =
  | 'instagram'
  | 'whatsapp'
  | 'phone'
  | 'facebook'
  | 'tiktok'
  | 'telegram'
  | 'email'
  | 'address';

export interface SocialChannel {
  id: string;
  platform: SocialPlatform;
  label: string;
  value: string;
  url: string;
  active: boolean;
}

export type DeliveryType = 'home' | 'desk';

export type OrderStatus = 'new' | 'confirmed' | 'shipping' | 'delivered' | 'rejected' | 'cancelled';

export interface OrderItem {
  productId: string;
  productName: string;
  size: SizeKey;
  color?: string;
  quantity: number;
  unitPrice: number;
  image: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  createdAt: string;
  updatedAt?: string;
  customerName: string;
  customerPhone: string;
  wilayaCode: string;
  wilayaName: string;
  municipality: string;
  officeId: string;
  officeName: string;
  deliveryType: DeliveryType;
  addressNote: string;
  items: OrderItem[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  status: OrderStatus;
  ecotrackTracking?: string;
  ecotrackStatus?: string;
  ecotrackSentAt?: string;
}

export interface DeliveryCatalogBundle {
  offices: DeliveryOffice[];
  municipalityOverrides: MunicipalityOverride[];
  wilayaRates: Record<string, Record<string, OfficeRate>>;
  customMunicipalities?: Record<string, string[]>;
  updatedAt: string;
}

export interface StoreSettings {
  storeName: string;
  migrationCompleted: boolean;
  migratedAt?: string;
  cloudinaryCloudName?: string;
  cloudinaryUploadPreset?: string;
  deliveryCatalog?: DeliveryCatalogBundle;
  socialsCatalog?: SocialChannel[];
  migrationCounts?: {
    products: number;
    orders: number;
    offices: number;
    wilayas: number;
    municipalityOverrides: number;
    socials: number;
  };
}

export interface StoreData {
  products: Product[];
  offices: DeliveryOffice[];
  wilayas: WilayaData[];
  municipalityOverrides: MunicipalityOverride[];
  socials: SocialChannel[];
  orders: Order[];
  adminPin?: string;
}
