import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, MapPin, Truck } from 'lucide-react';
import type { DeliveryOffice, DeliveryType, MunicipalityOverride, WilayaData } from '../types/store';
import {
  doesWilayaHaveAnyDelivery,
  formatDzd,
  getAvailableOfficesForLocation,
  resolveDeliveryFee,
} from '../utils/delivery';

interface DeliveryEstimatorSectionProps {
  wilayas: WilayaData[];
  offices: DeliveryOffice[];
  overrides: MunicipalityOverride[];
}

export function DeliveryEstimatorSection({
  wilayas,
  offices,
  overrides,
}: DeliveryEstimatorSectionProps) {
  const activeOffices = useMemo(() => offices.filter((o) => o.active), [offices]);
  const [selectedWilayaCode, setSelectedWilayaCode] = useState<string>('16');
  const [selectedMunicipality, setSelectedMunicipality] = useState<string>('الجزائر الوسطى');
  const [selectedOfficeId, setSelectedOfficeId] = useState<string>(
    () => activeOffices[0]?.id || 'worldexpress'
  );
  const [deliveryType, setDeliveryType] = useState<DeliveryType>('home');

  const currentWilaya = useMemo(
    () => wilayas.find((w) => w.code === selectedWilayaCode) || wilayas[0],
    [wilayas, selectedWilayaCode]
  );

  useEffect(() => {
    if (!currentWilaya) return;
    if (
      currentWilaya.municipalities.length > 0 &&
      !currentWilaya.municipalities.includes(selectedMunicipality)
    ) {
      setSelectedMunicipality(currentWilaya.municipalities[0]);
    }
  }, [currentWilaya, selectedMunicipality]);

  const handleWilayaChange = (code: string) => {
    setSelectedWilayaCode(code);
    const nextW = wilayas.find((w) => w.code === code);
    if (nextW && nextW.municipalities.length > 0) {
      setSelectedMunicipality(nextW.municipalities[0]);
    } else {
      setSelectedMunicipality('');
    }
  };

  const availableOfficesForLocation = useMemo(
    () =>
      getAvailableOfficesForLocation({
        wilaya: currentWilaya,
        municipality: selectedMunicipality,
        offices: activeOffices,
        overrides,
      }),
    [currentWilaya, selectedMunicipality, activeOffices, overrides]
  );

  const effectiveOfficeId = useMemo(() => {
    if (availableOfficesForLocation.length > 0) {
      const match = availableOfficesForLocation.find((o) => o.office.id === selectedOfficeId);
      return match ? match.office.id : availableOfficesForLocation[0].office.id;
    }
    return activeOffices.find((o) => o.id === selectedOfficeId)?.id || activeOffices[0]?.id || '';
  }, [availableOfficesForLocation, activeOffices, selectedOfficeId]);

  const effectiveOfficeName =
    activeOffices.find((o) => o.id === effectiveOfficeId)?.name || 'مكتب التوصيل';

  const wilayaAvailabilityMap = useMemo(() => {
    const map = new Map<string, { anyAvailable: boolean; homeAvailable: boolean; deskAvailable: boolean }>();
    for (const w of wilayas) {
      map.set(
        w.code,
        doesWilayaHaveAnyDelivery({
          wilaya: w,
          offices: activeOffices,
          overrides,
        })
      );
    }
    return map;
  }, [wilayas, activeOffices, overrides]);

  const wilayaAvailability = useMemo(
    () =>
      (currentWilaya && wilayaAvailabilityMap.get(currentWilaya.code)) || {
        anyAvailable: false,
        homeAvailable: false,
        deskAvailable: false,
      },
    [currentWilaya, wilayaAvailabilityMap]
  );

  const homeOption = resolveDeliveryFee({
    wilaya: currentWilaya,
    municipality: selectedMunicipality,
    officeId: effectiveOfficeId,
    deliveryType: 'home',
    overrides,
  });

  const deskOption = resolveDeliveryFee({
    wilaya: currentWilaya,
    municipality: selectedMunicipality,
    officeId: effectiveOfficeId,
    deliveryType: 'desk',
    overrides,
  });

  const homeFee = homeOption.fee;
  const deskFee = deskOption.fee;
  const homeAvailable = homeOption.available;
  const deskAvailable = deskOption.available;
  const anyAvailable = homeAvailable || deskAvailable;

  useEffect(() => {
    if (!anyAvailable) return;
    if (deliveryType === 'home' && !homeAvailable && deskAvailable) {
      setDeliveryType('desk');
    } else if (deliveryType === 'desk' && !deskAvailable && homeAvailable) {
      setDeliveryType('home');
    }
  }, [anyAvailable, homeAvailable, deskAvailable, deliveryType]);

  const { fee, available } = resolveDeliveryFee({
    wilaya: currentWilaya,
    municipality: selectedMunicipality,
    officeId: effectiveOfficeId,
    deliveryType,
    overrides,
  });

  return (
    <section
      id="delivery"
      className="mx-auto max-w-[1200px] px-4 sm:px-6 lg:px-8 py-10 sm:py-16 border-t border-black/8"
    >
      <div className="bg-white border border-black/8 rounded-2xl p-4 sm:p-8 lg:p-10 space-y-5 sm:space-y-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#946B3B]">
              <Truck className="h-4 w-4 shrink-0" />
              <span>حاسبة أسعار التوصيل — 69 ولاية وجميع البلديات</span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-[#141518]" style={{ textWrap: 'balance' }}>
              تعرف على تكلفة التوصيل إلى ولايتك وبلديتك
            </h2>
            <p className="text-sm text-[#5C5E64]">
              أسعار محدثة عبر مكتب {activeOffices[0]?.name || 'World Express'} حسب الولاية والبلدية مع
              خيار الاستلام من المكتب أو التوصيل لباب المنزل.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#3C3E44]">
              الولاية ({wilayas.length || 69} ولاية)
            </span>
            <select
              value={currentWilaya?.code || ''}
              onChange={(e) => handleWilayaChange(e.target.value)}
              className="w-full h-11 rounded-lg border border-black/14 bg-[#F9F9F7] px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none"
            >
              {wilayas.length === 0 ? (
                <option value="">جاري تحميل قائمة 69 ولاية...</option>
              ) : (
                wilayas.map((w) => {
                  const avail = wilayaAvailabilityMap.get(w.code) || {
                    anyAvailable: false,
                    homeAvailable: false,
                    deskAvailable: false,
                  };
                  let suffix = '';
                  if (!avail.anyAvailable) suffix = ' — لا يوجد توصيل';
                  else if (!avail.deskAvailable) suffix = ' — منزل فقط';
                  else if (!avail.homeAvailable) suffix = ' — مكتب فقط';
                  return (
                    <option key={w.code} value={w.code}>
                      {w.code} — {w.nameAr}
                      {suffix}
                    </option>
                  );
                })
              )}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-[#3C3E44]">البلدية</span>
            <select
              value={selectedMunicipality}
              onChange={(e) => setSelectedMunicipality(e.target.value)}
              disabled={!wilayaAvailability.anyAvailable || wilayas.length === 0}
              className="w-full h-11 rounded-lg border border-black/14 bg-[#F9F9F7] px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none disabled:opacity-50"
            >
              {(currentWilaya?.municipalities || []).map((m, idx) => (
                <option key={`${m}-${idx}`} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span className="text-xs font-semibold text-[#3C3E44]">مكتب التوصيل</span>
              {availableOfficesForLocation.length > 1 && (
                <span className="text-[11px] font-semibold text-[#946B3B]">
                  ({availableOfficesForLocation.length} مكاتب متاحة)
                </span>
              )}
            </div>
            <select
              value={effectiveOfficeId}
              onChange={(e) => setSelectedOfficeId(e.target.value)}
              disabled={availableOfficesForLocation.length === 0}
              className="w-full h-11 rounded-lg border border-black/14 bg-[#F9F9F7] px-3 text-sm text-[#141518] focus:border-[#141518] focus:outline-none disabled:opacity-50"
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
            <span className="block text-xs font-semibold text-[#3C3E44]">طريقة التوصيل</span>
            <div className="grid grid-cols-2 gap-2 h-11">
              <button
                type="button"
                disabled={!homeAvailable}
                onClick={() => setDeliveryType('home')}
                className={`rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                  deliveryType === 'home' && homeAvailable
                    ? 'border-[#141518] bg-[#141518] text-white'
                    : 'border-black/14 bg-[#F9F9F7] text-[#141518] hover:border-black/30'
                }`}
              >
                {homeAvailable ? 'للمنزل' : 'المنزل غير متاح'}
              </button>
              <button
                type="button"
                disabled={!deskAvailable}
                onClick={() => setDeliveryType('desk')}
                className={`rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                  deliveryType === 'desk' && deskAvailable
                    ? 'border-[#141518] bg-[#141518] text-white'
                    : 'border-black/14 bg-[#F9F9F7] text-[#141518] hover:border-black/30'
                }`}
              >
                {deskAvailable ? 'لمكتب التوصيل' : 'المكتب غير متاح'}
              </button>
            </div>
          </div>
        </div>

        {anyAvailable && available ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#141518] text-white p-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs text-white/70">
                <MapPin className="h-3.5 w-3.5 text-[#D2A773]" />
                <span>
                  {currentWilaya?.nameAr} · بلدية {selectedMunicipality || 'المركز'}
                </span>
              </div>
              <p className="text-sm text-white/85">
                المكتب:{' '}
                <span className="font-semibold text-white">
                  {deskAvailable ? formatDzd(deskFee) : 'غير متاح'}
                </span>{' '}
                · المنزل:{' '}
                <span className="font-semibold text-white">
                  {homeAvailable ? formatDzd(homeFee) : 'غير متاح'}
                </span>
              </p>
            </div>
            <div className="text-left">
              <span className="block text-xs text-white/65">السعر المختار</span>
              <span className="font-mono-num text-2xl font-bold text-[#E4BE8D]">{formatDzd(fee)}</span>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#FDF2F2] border border-[#C53030]/25 text-[#9B1C1C] p-5">
            <div className="flex items-start gap-3">
              <AlertCircle className="h-5 w-5 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-bold">
                  {wilayaAvailability.anyAvailable && selectedMunicipality
                    ? `لا يوجد توصيل حالياً إلى بلدية ${selectedMunicipality} (${currentWilaya?.nameAr}) عبر مكتب ${effectiveOfficeName}`
                    : `لا يوجد توصيل حالياً إلى ولاية ${currentWilaya?.nameAr} عبر مكتب ${effectiveOfficeName}`}
                </p>
                <p className="text-xs text-[#9B1C1C]/80">
                  يمكنك اختيار ولاية أخرى أو تجربة مكتب توصيل آخر متاح.
                </p>
              </div>
            </div>
            <span className="rounded-lg bg-white border border-[#C53030]/25 px-3 py-1.5 text-xs font-bold">
              لا يوجد توصيل
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
