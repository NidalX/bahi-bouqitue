import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  Home,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CartItem,
  DeliveryOffice,
  DeliveryType,
  MunicipalityOverride,
  Order,
  Product,
  SizeKey,
  WilayaData,
} from '../types/store';
import {
  doesWilayaHaveAnyDelivery,
  formatDzd,
  getAvailableOfficesForLocation,
  getOrderCooldownRemainingSeconds,
  getProductSizeStock,
  isValidAlgerianMobile,
  normalizeAlgerianPhone,
  resolveDeliveryFee,
} from '../utils/delivery';
import { optimizeImageUrl } from '../utils/cloudinary';

interface CheckoutDrawerProps {
  isOpen: boolean;
  initialView: 'cart' | 'checkout';
  cart: CartItem[];
  products: Product[];
  wilayas: WilayaData[];
  offices: DeliveryOffice[];
  overrides: MunicipalityOverride[];
  onClose: () => void;
  onUpdateQuantity: (productId: string, size: SizeKey, quantity: number, color?: string) => void;
  onRemoveItem: (productId: string, size: SizeKey, color?: string) => void;
  onPlaceOrder: (payload: {
    customerName: string;
    customerPhone: string;
    wilayaCode: string;
    municipality: string;
    officeId: string;
    deliveryType: DeliveryType;
    addressNote: string;
  }) => Promise<Order>;
}

export function CheckoutDrawer({
  isOpen,
  initialView,
  cart,
  products,
  wilayas,
  offices,
  overrides,
  onClose,
  onUpdateQuantity,
  onRemoveItem,
  onPlaceOrder,
}: CheckoutDrawerProps) {
  const activeOffices = useMemo(() => offices.filter((o) => o.active), [offices]);
  const [step, setStep] = useState<'cart' | 'checkout' | 'receipt'>(initialView);
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [wilayaSearch, setWilayaSearch] = useState('');
  const [wilayaCode, setWilayaCode] = useState('16');
  const [municipalitySelect, setMunicipalitySelect] = useState('الجزائر الوسطى');
  const [customMunicipality, setCustomMunicipality] = useState('');
  const [officeId, setOfficeId] = useState(() => activeOffices[0]?.id || 'worldexpress');
  const [deliveryType, setDeliveryType] = useState<DeliveryType>('home');
  const [addressNote, setAddressNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);

  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setStep(initialView);
      setErrorMsg('');
      setConfirmedOrder(null);
    }
  }, [isOpen, initialView]);

  useEffect(() => {
    if (activeOffices.length > 0 && !activeOffices.some((o) => o.id === officeId)) {
      setOfficeId(activeOffices[0].id);
    }
  }, [activeOffices, officeId]);

  const filteredWilayas = useMemo(() => {
    const q = wilayaSearch.trim().toLowerCase();
    if (!q) return wilayas;
    return wilayas.filter(
      (w) =>
        w.code.includes(q) ||
        w.nameAr.includes(q) ||
        w.nameFr.toLowerCase().includes(q)
    );
  }, [wilayas, wilayaSearch]);

  const selectedWilaya = useMemo(
    () => wilayas.find((w) => w.code === wilayaCode) || wilayas[0],
    [wilayas, wilayaCode]
  );

  // Keep municipality synced if selected wilaya changes or doesn't include current municipality
  useEffect(() => {
    if (!selectedWilaya) return;
    if (
      municipalitySelect !== '__custom__' &&
      selectedWilaya.municipalities.length > 0 &&
      !selectedWilaya.municipalities.includes(municipalitySelect)
    ) {
      setMunicipalitySelect(selectedWilaya.municipalities[0]);
    }
  }, [selectedWilaya, municipalitySelect]);

  const handleWilayaSelect = (code: string) => {
    setWilayaCode(code);
    const nextW = wilayas.find((w) => w.code === code);
    if (nextW && nextW.municipalities.length > 0) {
      setMunicipalitySelect(nextW.municipalities[0]);
    } else {
      setMunicipalitySelect('__custom__');
    }
    setCustomMunicipality('');
  };

  const effectiveMunicipality =
    municipalitySelect === '__custom__'
      ? customMunicipality.trim()
      : municipalitySelect || selectedWilaya?.municipalities[0] || '';

  const cartDetails = useMemo(() => {
    return cart
      .map((item) => {
        const product = products.find((p) => p.id === item.productId);
        if (!product) return null;
        return {
          ...item,
          product,
          lineTotal: product.price * item.quantity,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }, [cart, products]);

  const subtotal = useMemo(
    () => cartDetails.reduce((acc, item) => acc + item.lineTotal, 0),
    [cartDetails]
  );

  const availableOfficesForLocation = useMemo(
    () =>
      getAvailableOfficesForLocation({
        wilaya: selectedWilaya,
        municipality: effectiveMunicipality,
        offices: activeOffices,
        overrides,
      }),
    [selectedWilaya, effectiveMunicipality, activeOffices, overrides]
  );

  const effectiveOfficeId = useMemo(() => {
    if (availableOfficesForLocation.length > 0) {
      const match = availableOfficesForLocation.find((o) => o.office.id === officeId);
      return match ? match.office.id : availableOfficesForLocation[0].office.id;
    }
    return activeOffices.find((o) => o.id === officeId)?.id || activeOffices[0]?.id || 'worldexpress';
  }, [availableOfficesForLocation, activeOffices, officeId]);

  const effectiveOfficeName =
    activeOffices.find((o) => o.id === effectiveOfficeId)?.name || 'مكتب التوصيل';

  const homeOption = resolveDeliveryFee({
    wilaya: selectedWilaya,
    municipality: effectiveMunicipality,
    officeId: effectiveOfficeId,
    deliveryType: 'home',
    overrides,
  });

  const deskOption = resolveDeliveryFee({
    wilaya: selectedWilaya,
    municipality: effectiveMunicipality,
    officeId: effectiveOfficeId,
    deliveryType: 'desk',
    overrides,
  });

  const wilayaAvailability = useMemo(
    () =>
      doesWilayaHaveAnyDelivery({
        wilaya: selectedWilaya,
        offices: activeOffices,
        overrides,
      }),
    [selectedWilaya, activeOffices, overrides]
  );

  const homeOptionFee = homeOption.fee;
  const deskOptionFee = deskOption.fee;
  const homeAvailable = homeOption.available;
  const deskAvailable = deskOption.available;
  const anyAvailable = homeAvailable || deskAvailable;

  const alternativeAvailableOffices = useMemo(() => {
    return availableOfficesForLocation
      .filter((item) => item.office.id !== effectiveOfficeId)
      .map((item) => item.office);
  }, [availableOfficesForLocation, effectiveOfficeId]);

  useEffect(() => {
    if (!anyAvailable) return;
    if (deliveryType === 'home' && !homeAvailable && deskAvailable) {
      setDeliveryType('desk');
    } else if (deliveryType === 'desk' && !deskAvailable && homeAvailable) {
      setDeliveryType('home');
    }
  }, [anyAvailable, homeAvailable, deskAvailable, deliveryType]);

  const { fee: deliveryFee, isOverride, available: isDeliveryAvailable } = resolveDeliveryFee({
    wilaya: selectedWilaya,
    municipality: effectiveMunicipality,
    officeId: effectiveOfficeId,
    deliveryType,
    overrides,
  });

  const canSubmitOrder = Boolean(selectedWilaya) && anyAvailable && isDeliveryAvailable;
  const total = subtotal + deliveryFee;

  if (!isOpen) return null;

  const submitOrder = async () => {
    setErrorMsg('');

    const cooldownRemaining = getOrderCooldownRemainingSeconds();
    if (cooldownRemaining > 0) {
      setErrorMsg(`يرجى الانتظار ${cooldownRemaining} ثانية قبل إرسال طلب جديد لتفادي التكرار`);
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (!customerName.trim()) {
      setErrorMsg('يرجى إدخال الاسم الكامل');
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const normalizedPhone = normalizeAlgerianPhone(customerPhone);
    if (!isValidAlgerianMobile(normalizedPhone)) {
      setErrorMsg('يرجى إدخال رقم هاتف صحيح');
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!effectiveMunicipality) {
      setErrorMsg('يرجى اختيار أو كتابة اسم البلدية');
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (!anyAvailable || !isDeliveryAvailable) {
      setErrorMsg(
        anyAvailable
          ? `عذراً، طريقة الاستلام (${deliveryType === 'home' ? 'للمنزل' : 'من المكتب'}) غير متاحة حالياً لولاية ${selectedWilaya?.nameAr || ''}`
          : `عذراً، لا يوجد توصيل إلى ولاية ${selectedWilaya?.nameAr || ''} — لا يمكن إتمام الطلب لهذه الولاية`
      );
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    if (cartDetails.length === 0) {
      setErrorMsg('سلة المشتريات فارغة');
      return;
    }

    setSubmitting(true);
    try {
      const order = await onPlaceOrder({
        customerName: customerName.trim(),
        customerPhone: normalizedPhone,
        wilayaCode: selectedWilaya.code,
        municipality: effectiveMunicipality,
        officeId: effectiveOfficeId,
        deliveryType,
        addressNote: addressNote.trim(),
      });
      setConfirmedOrder(order);
      setStep('receipt');
      setCustomerName('');
      setCustomerPhone('');
      setAddressNote('');
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'تعذر تسجيل الطلب، يرجى المحاولة مجدداً');
      scrollBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="سلة المشتريات وإتمام الطلب"
    >
      <div className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-black/10 px-4 sm:px-6 py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <ShoppingBag className="h-5 w-5 text-[#141518] shrink-0" />
            <h2 className="text-base sm:text-lg font-bold text-[#141518] truncate">
              {step === 'receipt'
                ? 'تم تسجيل طلبك'
                : step === 'checkout'
                  ? 'معلومات الزبون وإتمام الشراء'
                  : `سلة المشتريات (${cartDetails.reduce((s, i) => s + i.quantity, 0)})`}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق السلة"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#5C5E64] hover:bg-black/5 transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div ref={scrollBodyRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5 space-y-5 sm:space-y-6">
          {step === 'receipt' && confirmedOrder ? (
            <div className="space-y-6 py-4">
              <div className="rounded-2xl bg-[#F2F7F4] border border-[#1E6F4E]/25 p-6 text-center space-y-3">
                <CheckCircle2 className="h-14 w-14 text-[#1E6F4E] mx-auto" />
                <h3 className="text-2xl font-bold text-[#141518]">شكراً، تم تسجيل طلبك!</h3>
                <p className="text-sm font-semibold text-[#1E6F4E]">
                  رقم الطلب: <span className="font-mono-num">{confirmedOrder.orderNumber}</span>
                </p>
                <p className="text-sm text-[#4A4C52]">
                  تم حفظ طلبك في قاعدة بيانات المتجر بنجاح. سيتواصل معك فريق باهي بوتيك عبر الرقم{' '}
                  <span className="font-mono-num font-semibold" dir="ltr">
                    {confirmedOrder.customerPhone}
                  </span>{' '}
                  لتأكيد الشحن.
                </p>
              </div>

              <div className="rounded-xl border border-black/10 p-5 space-y-3 text-sm">
                <div className="flex justify-between">
                  <span className="text-[#64676E]">الزبون:</span>
                  <span className="font-semibold text-[#141518]">{confirmedOrder.customerName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64676E]">الوجهة:</span>
                  <span className="font-semibold text-[#141518]">
                    {confirmedOrder.wilayaCode} {confirmedOrder.wilayaName} — {confirmedOrder.municipality}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#64676E]">مكتب التوصيل:</span>
                  <span className="font-semibold text-[#141518]">
                    {confirmedOrder.officeName} ({confirmedOrder.deliveryType === 'home' ? 'للمنزل' : 'للمكتب'})
                  </span>
                </div>
                <div className="border-t border-black/8 pt-3 space-y-2">
                  {confirmedOrder.items.map((item, idx) => (
                    <div key={idx} className="flex justify-between gap-2 text-xs text-[#4A4C52]">
                      <span>
                        {item.productName} ({item.size}
                        {item.color ? ` · ${item.color}` : ''} × {item.quantity})
                      </span>
                      <span className="font-mono-num font-semibold text-[#141518] shrink-0">
                        {formatDzd(item.unitPrice * item.quantity)}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="border-t border-black/8 pt-3 space-y-1.5">
                  <div className="flex justify-between text-xs text-[#64676E]">
                    <span>المجموع الفرعي:</span>
                    <span className="font-mono-num">{formatDzd(confirmedOrder.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-xs text-[#64676E]">
                    <span>سعر التوصيل:</span>
                    <span className="font-mono-num">{formatDzd(confirmedOrder.deliveryFee)}</span>
                  </div>
                  <div className="flex justify-between text-base font-bold text-[#141518] pt-1">
                    <span>الإجمالي عند الاستلام:</span>
                    <span className="font-mono-num">{formatDzd(confirmedOrder.total)}</span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[44px] rounded-lg bg-[#141518] text-white text-sm font-semibold hover:bg-[#272930] transition-colors"
              >
                العودة إلى المتجر
              </button>
            </div>
          ) : cartDetails.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
              <ShoppingBag className="h-12 w-12 text-[#A0A3AA] stroke-[1.4]" />
              <div className="space-y-1">
                <p className="text-base font-semibold text-[#141518]">سلة المشتريات فارغة</p>
                <p className="text-sm text-[#64676E]">اختر قطعة من التشكيلة وحدد المقاس المناسب للبدء.</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] rounded-lg bg-[#141518] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#272930] transition-colors"
              >
                متابعة التسوق
              </button>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-[#141518]">القطع المختارة</h3>
                  {step === 'checkout' && (
                    <button
                      type="button"
                      onClick={() => setStep('cart')}
                      className="text-xs font-semibold text-[#946B3B] hover:underline"
                    >
                      تعديل السلة
                    </button>
                  )}
                </div>
                <div className="divide-y divide-black/8 border border-black/8 rounded-xl bg-[#FAF9F7]">
                  {cartDetails.map((item) => {
                    const maxAvail = getProductSizeStock(item.product, item.size, item.color);
                    return (
                      <div
                        key={`${item.productId}-${item.size}-${item.color || ''}`}
                        className="flex items-center gap-3 p-3 sm:p-3.5"
                      >
                        <img
                          src={optimizeImageUrl(item.product.image, 200)}
                          alt={item.product.name}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="h-14 w-14 sm:h-16 sm:w-16 rounded-lg object-contain bg-white border border-black/6 shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-sm font-semibold text-[#141518] truncate">{item.product.name}</p>
                          <p className="text-xs text-[#64676E]">
                            المقاس: <span className="font-display font-bold">{item.size}</span>
                            {item.color ? ` · اللون: ${item.color}` : ''} ·{' '}
                            <span className="font-mono-num">{formatDzd(item.product.price)}</span>
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <div className="inline-flex items-center border border-black/12 rounded-md bg-white h-8">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateQuantity(
                                    item.productId,
                                    item.size,
                                    Math.max(1, item.quantity - 1),
                                    item.color
                                  )
                                }
                                aria-label="إنقاص"
                                className="px-2 h-full hover:bg-black/5"
                              >
                                <Minus className="h-3 w-3" />
                              </button>
                              <span className="px-2.5 text-xs font-semibold tabular-nums">{item.quantity}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateQuantity(
                                    item.productId,
                                    item.size,
                                    Math.min(maxAvail, item.quantity + 1),
                                    item.color
                                  )
                                }
                                disabled={item.quantity >= maxAvail}
                                aria-label="زيادة"
                                className="px-2 h-full hover:bg-black/5 disabled:opacity-40"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                            </div>
                            <button
                              type="button"
                              onClick={() => onRemoveItem(item.productId, item.size, item.color)}
                              aria-label="حذف المنتج"
                              className="p-1.5 text-[#8A2E2E] hover:bg-[#8A2E2E]/10 rounded-md transition-colors"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                        <span className="font-mono-num text-xs sm:text-sm font-bold text-[#141518] shrink-0">
                          {formatDzd(item.lineTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {step === 'checkout' && (
                <div className="space-y-4 pt-2 border-t border-black/10">
                  <h3 className="text-sm font-bold text-[#141518]">بيانات التوصيل والاستلام</h3>

                  {wilayas.length > 0 && selectedWilaya && !anyAvailable && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl bg-[#FDF2F2] border border-[#C53030]/35 px-3.5 py-3 text-xs font-semibold text-[#9B1C1C]"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-bold">
                          {wilayaAvailability.anyAvailable && effectiveMunicipality
                            ? `عذراً، لا يوجد توصيل حالياً إلى بلدية ${effectiveMunicipality} (${selectedWilaya.nameAr})`
                            : `عذراً، لا يوجد توصيل حالياً إلى ولاية ${selectedWilaya.nameAr}`}
                          {alternativeAvailableOffices.length > 0
                            ? ` عبر مكتب ${effectiveOfficeName}`
                            : ''}
                          .
                        </p>
                        <p className="text-[11px] font-medium text-[#9B1C1C]/90">
                          {alternativeAvailableOffices.length > 0
                            ? `لا يمكن إتمام الطلب عبر هذا المكتب. يمكنك اختيار ولاية أخرى أو تغيير مكتب التوصيل إلى: ${alternativeAvailableOffices
                                .map((o) => o.name)
                                .join(' أو ')}.`
                            : 'لا يمكن إتمام الطلب لهذه الولاية حالياً، يرجى اختيار ولاية أخرى متاح لها التوصيل.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {errorMsg && (
                    <div className="rounded-lg bg-[#FDF2F2] border border-[#C53030]/25 px-3.5 py-2.5 text-xs font-semibold text-[#9B1C1C]">
                      {errorMsg}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-[#3C3E44]">الاسم الكامل *</span>
                      <input
                        type="text"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="مثال: محمد أمين"
                        className="w-full h-11 rounded-lg border border-black/15 bg-[#F9F9F7] px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-[#3C3E44]">رقم الهاتف *</span>
                      <input
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        maxLength={20}
                        dir="ltr"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        placeholder="0557154487"
                        className="w-full h-11 rounded-lg border border-black/15 bg-[#F9F9F7] px-3 text-sm text-left font-mono-num text-[#141518] focus:border-[#141518] focus:outline-none"
                      />
                    </label>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#3C3E44]">الولاية (69 ولاية) *</span>
                      <input
                        type="text"
                        value={wilayaSearch}
                        onChange={(e) => setWilayaSearch(e.target.value)}
                        placeholder="بحث بالاسم أو الرقم..."
                        className="h-9 sm:h-8 w-full sm:w-44 rounded-md border border-black/12 bg-white px-2.5 text-xs focus:border-[#141518] focus:outline-none"
                      />
                    </div>
                    <select
                      value={selectedWilaya?.code || ''}
                      onChange={(e) => handleWilayaSelect(e.target.value)}
                      className={`w-full h-11 rounded-lg border px-3 text-sm focus:outline-none ${
                        wilayas.length > 0 && !anyAvailable
                          ? 'border-[#C53030]/50 bg-[#FDF2F2] text-[#9B1C1C] font-semibold focus:border-[#9B1C1C]'
                          : 'border-black/15 bg-[#F9F9F7] text-[#141518] focus:border-[#141518]'
                      }`}
                    >
                      {wilayas.length === 0 ? (
                        <option value="">جاري تحميل الولايات...</option>
                      ) : (
                        filteredWilayas.map((w) => {
                          const avail = doesWilayaHaveAnyDelivery({
                            wilaya: w,
                            offices: activeOffices,
                            overrides,
                          });
                          let suffix = '';
                          if (!avail.anyAvailable) suffix = ' — لا يوجد توصيل';
                          else if (!avail.deskAvailable) suffix = ' — منزل فقط';
                          else if (!avail.homeAvailable) suffix = ' — مكتب فقط';
                          return (
                            <option key={w.code} value={w.code}>
                              {w.code} — {w.nameAr} ({w.nameFr})
                              {suffix}
                            </option>
                          );
                        })
                      )}
                    </select>
                    {wilayas.length > 0 && selectedWilaya && !anyAvailable && (
                      <p className="text-xs font-semibold text-[#9B1C1C]">
                        {wilayaAvailability.anyAvailable && effectiveMunicipality
                          ? `لا يوجد توصيل إلى بلدية ${effectiveMunicipality} — يمكنك اختيار بلدية أخرى.`
                          : `لا يوجد توصيل إلى ولاية ${selectedWilaya.nameAr} — لا يمكن إرسال طلب لهذه الولاية.`}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-[#3C3E44]">البلدية *</span>
                      <select
                        value={municipalitySelect}
                        onChange={(e) => setMunicipalitySelect(e.target.value)}
                        disabled={!wilayaAvailability.anyAvailable || wilayas.length === 0}
                        className="w-full h-11 rounded-lg border border-black/15 bg-[#F9F9F7] px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {(selectedWilaya?.municipalities || []).map((m, idx) => (
                          <option key={`${m}-${idx}`} value={m}>
                            {m}
                          </option>
                        ))}
                        <option value="__custom__">أخرى (كتابة اسم البلدية يدوياً)</option>
                      </select>
                    </label>
                    {municipalitySelect === '__custom__' && wilayaAvailability.anyAvailable && (
                      <input
                        type="text"
                        value={customMunicipality}
                        onChange={(e) => setCustomMunicipality(e.target.value)}
                        placeholder="اكتب اسم البلدية..."
                        className="w-full h-11 rounded-lg border border-black/15 bg-white px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none"
                      />
                    )}
                  </div>

                  <label className="block space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#3C3E44]">مكتب التوصيل *</span>
                      {availableOfficesForLocation.length > 1 && (
                        <span className="text-[11px] font-semibold text-[#946B3B]">
                          تتوفر {availableOfficesForLocation.length} مكاتب لهذه البلدية
                        </span>
                      )}
                    </div>
                    <select
                      value={effectiveOfficeId}
                      onChange={(e) => setOfficeId(e.target.value)}
                      disabled={availableOfficesForLocation.length === 0}
                      className="w-full h-11 rounded-lg border border-black/15 bg-[#F9F9F7] px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none disabled:opacity-50"
                    >
                      {availableOfficesForLocation.length > 0 ? (
                        availableOfficesForLocation.map((item) => {
                          const parts = [
                            item.homeAvailable ? `منزل: ${formatDzd(item.homeFee)}` : '',
                            item.deskAvailable ? `مكتب: ${formatDzd(item.deskFee)}` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ');
                          return (
                            <option key={item.office.id} value={item.office.id}>
                              {item.office.name}
                              {parts ? ` (${parts})` : ''}
                            </option>
                          );
                        })
                      ) : (
                        activeOffices.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))
                      )}
                    </select>
                  </label>

                  <div className="space-y-1.5">
                    <span className="block text-xs font-semibold text-[#3C3E44]">طريقة الاستلام *</span>
                    {!anyAvailable ? (
                      <div className="rounded-xl border border-[#C53030]/30 bg-[#FDF2F2] px-3.5 py-3 text-xs font-semibold text-[#9B1C1C]">
                        عذراً، لا يوجد توصيل حالياً إلى ولاية {selectedWilaya?.nameAr}
                        {alternativeAvailableOffices.length > 0
                          ? ` عبر مكتب ${effectiveOfficeName}. يرجى اختيار ولاية أخرى أو تجربة مكتب توصيل آخر.`
                          : '، ولا يمكن إتمام الطلب لهذه الولاية.'}
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
                          <button
                            type="button"
                            disabled={!homeAvailable}
                            onClick={() => setDeliveryType('home')}
                            className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1.5 sm:gap-2 rounded-xl border p-3 sm:p-3.5 text-right transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                              deliveryType === 'home' && homeAvailable
                                ? 'border-[#141518] bg-[#141518] text-white'
                                : 'border-black/14 bg-[#F9F9F7] text-[#141518] hover:border-black/30'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 sm:gap-2">
                              <Home className="h-4 w-4 shrink-0" />
                              <span className="text-xs font-semibold">توصيل للمنزل</span>
                            </div>
                            <span className="font-mono-num text-xs font-bold">
                              {homeAvailable ? formatDzd(homeOptionFee) : 'غير متاح'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={!deskAvailable}
                            onClick={() => setDeliveryType('desk')}
                            className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-1.5 sm:gap-2 rounded-xl border p-3 sm:p-3.5 text-right transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                              deliveryType === 'desk' && deskAvailable
                                ? 'border-[#141518] bg-[#141518] text-white'
                                : 'border-black/14 bg-[#F9F9F7] text-[#141518] hover:border-black/30'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 sm:gap-2">
                              <Building2 className="h-4 w-4 shrink-0" />
                              <span className="text-xs font-semibold">استلام من المكتب</span>
                            </div>
                            <span className="font-mono-num text-xs font-bold">
                              {deskAvailable ? formatDzd(deskOptionFee) : 'غير متاح'}
                            </span>
                          </button>
                        </div>
                        {(!homeAvailable || !deskAvailable) && (
                          <p className="text-[11px] text-[#946B3B] font-semibold">
                            {!deskAvailable
                              ? `ملاحظة: خدمة الاستلام من المكتب غير متوفرة حالياً في هذه ${
                                  homeOption.isOverride || deskOption.isOverride ? 'البلدية' : 'الولاية'
                                }؛ يتوفر التوصيل للمنزل فقط.`
                              : `ملاحظة: التوصيل للمنزل غير متوفر حالياً في هذه ${
                                  homeOption.isOverride || deskOption.isOverride ? 'البلدية' : 'الولاية'
                                }؛ يتوفر الاستلام من المكتب فقط.`}
                          </p>
                        )}
                        {isOverride && (
                          <p className="text-xs text-[#946B3B]">
                            تم تطبيق تعريفة التوصيل المخصصة لبلدية {effectiveMunicipality}.
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-[#3C3E44]">عنوان إضافي / ملاحظة (اختياري)</span>
                    <input
                      type="text"
                      disabled={!anyAvailable}
                      value={addressNote}
                      onChange={(e) => setAddressNote(e.target.value)}
                      placeholder="الحي، الشارع أو وقت الاتصال المفضل..."
                      className="w-full h-11 rounded-lg border border-black/15 bg-[#F9F9F7] px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </label>
                </div>
              )}
            </>
          )}
        </div>

        {step !== 'receipt' && cartDetails.length > 0 && (
          <div className="border-t border-black/10 bg-[#FAF9F7] px-4 sm:px-6 py-4 space-y-3">
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between text-[#5C5E64]">
                <span>مجموع المنتجات:</span>
                <span className="font-mono-num font-semibold text-[#141518]">{formatDzd(subtotal)}</span>
              </div>
              {step === 'checkout' && (
                <div className="flex justify-between text-[#5C5E64]">
                  <span>
                    التوصيل ({selectedWilaya?.nameAr}
                    {canSubmitOrder ? ` — ${deliveryType === 'home' ? 'للمنزل' : 'للمكتب'}` : ''}):
                  </span>
                  <span
                    className={`font-mono-num font-semibold ${
                      canSubmitOrder ? 'text-[#141518]' : 'text-[#9B1C1C]'
                    }`}
                  >
                    {canSubmitOrder ? formatDzd(deliveryFee) : 'لا يوجد توصيل'}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-base font-bold text-[#141518] pt-1 border-t border-black/8">
                <span>{step === 'checkout' ? 'المجموع الإجمالي:' : 'المجموع الفرعي:'}</span>
                <span className="font-mono-num">
                  {step === 'checkout' && !canSubmitOrder
                    ? 'غير متاح'
                    : formatDzd(step === 'checkout' ? total : subtotal)}
                </span>
              </div>
            </div>

            {step === 'cart' ? (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setStep('checkout')}
                  className="min-h-[44px] rounded-lg bg-[#141518] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#272930] transition-colors"
                >
                  شراء الآن
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] rounded-lg border border-black/15 bg-white px-4 py-2.5 text-sm font-semibold text-[#141518] hover:bg-[#F6F6F4] transition-colors"
                >
                  متابعة التسوق
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={submitOrder}
                disabled={submitting || !canSubmitOrder}
                className="w-full min-h-[46px] rounded-lg bg-[#141518] px-5 py-3 text-sm font-semibold text-white hover:bg-[#272930] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
              >
                {!canSubmitOrder
                  ? 'لا يوجد توصيل لهذه الولاية — لا يمكن الطلب'
                  : submitting
                    ? 'جاري تسجيل الطلب...'
                    : 'تأكيد الطلب — الدفع عند الاستلام'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
