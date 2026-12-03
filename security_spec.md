# Bahi Boutique — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Product Catalog Integrity**: Only verified administrators (`isAdmin()`) may create, update, or delete products, stock counts (`S`, `M`, `L`, `XL`), or prices. Public customers may only read published products (`published == true`).
2. **Order PII Isolation**: Customer orders contain PII (`customerName`, `customerPhone`, `addressNote`). Only verified administrators may read (`get` / `list`), update (`status`), or delete orders.
3. **Order Creation Integrity**: Public customers may create an order only with `status == 'new'`, valid bounded line items (`1..20`), non-negative totals, an existing `wilayaCode` in `/wilayas`, and an existing `officeId` in `/deliveryOffices`.
4. **Immutable Order Core Fields**: After creation, an order's `id`, `orderNumber`, `createdAt`, `customerName`, `customerPhone`, `items`, and `total` cannot be mutated; admin status transitions may only modify `status` and `updatedAt`.
5. **Delivery & Settings Protection**: Delivery offices, 69 Algerian wilayas, municipality overrides, social channels, and store settings are publicly readable (active/valid entries) and writable strictly by verified administrators.
6. **Privilege Escalation Prevention**: Only verified administrators may read or write `/admins/{uid}`, and no client user can self-assign admin roles.

## 2. The "Dirty Dozen" Attack Payloads
1. **Ghost Field Injection on Product**: Sending `{ ..., isAdminOverride: true }` on product create/update -> rejected by `keys().hasOnly(...)`.
2. **Unverified Admin Email Spoof**: Auth token with `email: "mohnidal05@gmail.com"` and `email_verified: false` -> rejected by `isVerifiedUser()`.
3. **Public Order PII Read**: Unauthenticated or non-admin user calling `getDoc` / `getDocs` on `/orders/{orderId}` -> rejected by `isAdmin()`.
4. **Order Status Shortcutting on Create**: Customer submitting an order with `status: "delivered"` -> rejected by `isValidOrderCreate()` requiring `status == 'new'`.
5. **Negative Price / Stock Poisoning**: Submitting `price: -500` or `stock.M: -1` -> rejected by `>= 0` numeric checks.
6. **ID Poisoning (1.5KB String)**: Using an oversized or special-character document ID (e.g. `../admin` or 2000-char ID) -> rejected by `isValidId()`.
7. **Orphaned Wilaya Reference**: Submitting an order with `wilayaCode: "99"` -> rejected by `exists(/databases/$(database)/documents/wilayas/99)`.
8. **Orphaned Delivery Office**: Submitting an order with `officeId: "fake_office"` -> rejected by `exists(/databases/$(database)/documents/deliveryOffices/fake_office)`.
9. **Immutable Order Tampering**: Updating `total` or `customerPhone` on an existing order -> rejected by `affectedKeys().hasOnly(['status', 'updatedAt'])`.
10. **Self-Assigned Admin Document**: Non-admin user creating `/admins/{uid}` -> rejected by `isAdmin()`.
11. **Oversized Order Line-Items Array**: Submitting an order with >20 items or non-map item -> rejected by `items.size() <= 20 && items[0] is map`.
12. **Customer Modifying Delivery Rates / Socials**: Non-admin user updating `/wilayas/16` or `/socials/soc-whatsapp` -> rejected by `isAdmin()`.
