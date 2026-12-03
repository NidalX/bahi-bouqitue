/**
 * Phase 0: Payload-First Security Test Cases for Bahi Boutique Firestore Rules.
 * Verifies that all 12 Dirty Dozen attack payloads violate the hardened rules contract
 * and are rejected with PERMISSION_DENIED.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  collectionPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  auth: { uid?: string; email?: string; email_verified?: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Reject ghost field on Product create',
    collectionPath: 'products/prod-ghost',
    operation: 'create',
    auth: { uid: 'admin-1', email: 'mohnidal05@gmail.com', email_verified: true },
    payload: {
      id: 'prod-ghost',
      name: 'Test Jacket',
      category: 'ملابس رجالية',
      price: 5000,
      description: 'Desc',
      image: '/img.jpg',
      stock: { S: 1, M: 1, L: 1, XL: 1 },
      published: true,
      featured: false,
      isAdminOverride: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Reject unverified email spoofing admin email',
    collectionPath: 'products/prod-spoof',
    operation: 'create',
    auth: { uid: 'spoof-1', email: 'mohnidal05@gmail.com', email_verified: false },
    payload: { id: 'prod-spoof', name: 'Spoof' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Reject non-admin reading order PII',
    collectionPath: 'orders/ord-1',
    operation: 'get',
    auth: { uid: 'customer-1', email: 'buyer@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Reject order created directly with delivered status',
    collectionPath: 'orders/ord-cheat',
    operation: 'create',
    auth: null,
    payload: {
      id: 'ord-cheat',
      orderNumber: 'BB-9999',
      customerName: 'Attacker',
      customerPhone: '0557154487',
      wilayaCode: '16',
      wilayaName: 'الجزائر',
      municipality: 'الجزائر الوسطى',
      officeId: 'worldexpress',
      officeName: 'World Express',
      deliveryType: 'home',
      addressNote: '',
      items: [{ productId: 'prod-wool-jacket', productName: 'Jacket', size: 'M', quantity: 1, unitPrice: 7800, image: '/img.jpg' }],
      subtotal: 7800,
      deliveryFee: 400,
      total: 8200,
      status: 'delivered',
      createdAt: '2026-12-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Reject negative product price',
    collectionPath: 'products/prod-neg',
    operation: 'create',
    auth: { uid: 'admin-1', email: 'mohnidal05@gmail.com', email_verified: true },
    payload: {
      id: 'prod-neg',
      name: 'Negative Item',
      category: 'ملابس رجالية',
      price: -100,
      description: 'Desc',
      image: '/img.jpg',
      stock: { S: 1, M: 1, L: 1, XL: 1 },
      published: true,
      featured: false,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Reject oversized / invalid document ID',
    collectionPath: `products/${'a'.repeat(200)}`,
    operation: 'create',
    auth: { uid: 'admin-1', email: 'mohnidal05@gmail.com', email_verified: true },
    payload: { id: 'a'.repeat(200) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Reject order referencing nonexistent wilayaCode 99',
    collectionPath: 'orders/ord-bad-wilaya',
    operation: 'create',
    auth: null,
    payload: { wilayaCode: '99', officeId: 'worldexpress', status: 'new' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Reject order referencing nonexistent officeId',
    collectionPath: 'orders/ord-bad-office',
    operation: 'create',
    auth: null,
    payload: { wilayaCode: '16', officeId: 'nonexistent', status: 'new' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Reject order update modifying immutable total field',
    collectionPath: 'orders/ord-1',
    operation: 'update',
    auth: { uid: 'admin-1', email: 'mohnidal05@gmail.com', email_verified: true },
    payload: { total: 0, status: 'confirmed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Reject non-admin creating /admins record',
    collectionPath: 'admins/attacker-uid',
    operation: 'create',
    auth: { uid: 'attacker-uid', email: 'attacker@example.com', email_verified: true },
    payload: { uid: 'attacker-uid', email: 'attacker@example.com', role: 'admin' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Reject order with >20 line items',
    collectionPath: 'orders/ord-overflow',
    operation: 'create',
    auth: null,
    payload: { items: Array.from({ length: 25 }, () => ({ productId: 'x' })), status: 'new' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Reject customer updating delivery rates or socials',
    collectionPath: 'socials/soc-whatsapp',
    operation: 'update',
    auth: { uid: 'customer-1', email: 'buyer@example.com', email_verified: true },
    payload: { value: '0000000000' },
    expected: 'PERMISSION_DENIED',
  },
];
