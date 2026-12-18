import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, Shirt, ShoppingBag } from 'lucide-react';
import type { Product, SizeKey } from '../types/store';
import { SIZES } from '../types/store';
import {
  formatDzd,
  getFirstAvailableSize,
  getProductColorTotalStock,
  getProductSizeStock,
  getTotalProductStock,
} from '../utils/delivery';
import { optimizeImageUrl } from '../utils/cloudinary';

interface ProductCardProps {
  product: Product;
  onAddToCart: (product: Product, size: SizeKey, quantity: number, color?: string) => void;
  prioritizeImage?: boolean;
}

export const ProductCard = memo(function ProductCard({
  product,
  onAddToCart,
  prioritizeImage = false,
}: ProductCardProps) {
  const images = useMemo(() => {
    const raw = [product.image, ...(product.galleryImages || [])]
      .map((u) => String(u || '').trim())
      .filter(Boolean);
    return Array.from(new Set(raw));
  }, [product.image, product.galleryImages]);

  const availableColors = useMemo(
    () => (product.colors || []).map((c) => c.trim()).filter(Boolean),
    [product.colors]
  );

  // Auto-rotate and allow manual navigation whenever multiple photos exist
  const hasMultipleImages = images.length > 1;
  const canSwipe = hasMultipleImages;

  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [loadedSlides, setLoadedSlides] = useState<Record<number, boolean>>({ 0: true });
  const [failedImages, setFailedImages] = useState<Record<number, boolean>>({});
  const [dragOffsetPx, setDragOffsetPx] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  const swipeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lockedHorizontal: boolean;
  } | null>(null);

  const initialColor =
    availableColors.length === 0
      ? ''
      : availableColors.find((c) => getProductColorTotalStock(product, c) > 0) ||
        availableColors[0];

  const [selectedColor, setSelectedColor] = useState<string>(initialColor);

  const [selectedSize, setSelectedSize] = useState<SizeKey>(() =>
    getFirstAvailableSize(product, initialColor || undefined)
  );
  const [quantity, setQuantity] = useState<number>(1);

  useEffect(() => {
    setActiveImageIdx(0);
    setLoadedSlides({ 0: true });
    setFailedImages({});
    setDragOffsetPx(0);
    setIsDragging(false);
    const nextColor =
      availableColors.length === 0
        ? ''
        : availableColors.find((c) => getProductColorTotalStock(product, c) > 0) ||
          availableColors[0];
    setSelectedColor(nextColor);
    setSelectedSize(getFirstAvailableSize(product, nextColor || undefined));
    setQuantity(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id]);

  useEffect(() => {
    if (activeImageIdx >= images.length) {
      setActiveImageIdx(0);
    }
  }, [activeImageIdx, images.length]);

  useEffect(() => {
    setLoadedSlides((prev) => {
      if (prev[activeImageIdx]) return prev;
      return { ...prev, [activeImageIdx]: true };
    });
  }, [activeImageIdx]);

  useEffect(() => {
    if (availableColors.length === 0) {
      setSelectedColor('');
    } else if (!availableColors.includes(selectedColor)) {
      const firstInStock = availableColors.find(
        (c) => getProductColorTotalStock(product, c) > 0
      );
      setSelectedColor(firstInStock || availableColors[0]);
    }
  }, [availableColors, selectedColor, product]);

  const totalStock = getTotalProductStock(product);
  const activeColor = availableColors.length > 0 ? selectedColor : undefined;
  const sizeStock = getProductSizeStock(product, selectedSize, activeColor);
  const selectedColorTotal = activeColor
    ? getProductColorTotalStock(product, activeColor)
    : totalStock;

  const handleColorChange = (color: string) => {
    setSelectedColor(color);
    const availForCurrentSize = getProductSizeStock(product, selectedSize, color);
    if (availForCurrentSize <= 0) {
      const nextSize = getFirstAvailableSize(product, color);
      setSelectedSize(nextSize);
      const nextMax = getProductSizeStock(product, nextSize, color);
      setQuantity((q) => (nextMax > 0 ? Math.min(q, nextMax) : 1));
    } else if (quantity > availForCurrentSize) {
      setQuantity(availForCurrentSize);
    }
  };

  const handleSizeChange = (size: SizeKey) => {
    setSelectedSize(size);
    const maxForSize = getProductSizeStock(product, size, activeColor);
    if (maxForSize <= 0) {
      setQuantity(1);
    } else if (quantity > maxForSize) {
      setQuantity(maxForSize);
    }
  };

  const handleDecrement = () => {
    setQuantity((prev) => Math.max(1, prev - 1));
  };

  const handleIncrement = () => {
    setQuantity((prev) => Math.min(Math.max(1, sizeStock), prev + 1));
  };

  const handleAdd = () => {
    if (sizeStock <= 0) return;
    onAddToCart(
      product,
      selectedSize,
      Math.min(quantity, sizeStock),
      activeColor || undefined
    );
    setQuantity(1);
  };

  const goToPrev = () => {
    if (!canSwipe) return;
    setActiveImageIdx((prev) => (prev - 1 + images.length) % images.length);
  };

  const goToNext = () => {
    if (!canSwipe) return;
    setActiveImageIdx((prev) => (prev + 1) % images.length);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canSwipe) return;
    if ((e.target as HTMLElement).closest('button')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    swipeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedHorizontal: false,
    };
    setIsDragging(true);
    setDragOffsetPx(0);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!canSwipe || !swipeRef.current || swipeRef.current.pointerId !== e.pointerId) return;
    const dx = e.clientX - swipeRef.current.startX;
    const dy = e.clientY - swipeRef.current.startY;
    if (!swipeRef.current.lockedHorizontal) {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        swipeRef.current.lockedHorizontal = true;
      } else if (Math.abs(dy) > 12) {
        swipeRef.current = null;
        setIsDragging(false);
        setDragOffsetPx(0);
        return;
      } else {
        return;
      }
    }
    const atStart = activeImageIdx === 0 && dx > 0;
    const atEnd = activeImageIdx === images.length - 1 && dx < 0;
    setDragOffsetPx(atStart || atEnd ? dx * 0.35 : dx);
  };

  const finishSwipe = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!swipeRef.current || swipeRef.current.pointerId !== e.pointerId) return;
    const dx = e.clientX - swipeRef.current.startX;
    const threshold = 42;
    if (swipeRef.current.lockedHorizontal) {
      if (dx <= -threshold && activeImageIdx < images.length - 1) {
        setActiveImageIdx((prev) => prev + 1);
      } else if (dx >= threshold && activeImageIdx > 0) {
        setActiveImageIdx((prev) => prev - 1);
      }
    }
    swipeRef.current = null;
    setIsDragging(false);
    setDragOffsetPx(0);
  };

  const displayedImages = canSwipe ? images : images.slice(0, 1);

  return (
    <article className="group flex flex-col bg-white border border-black/8 rounded-xl overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/5">
      <div
        dir="ltr"
        onPointerDown={canSwipe ? handlePointerDown : undefined}
        onPointerMove={canSwipe ? handlePointerMove : undefined}
        onPointerUp={canSwipe ? finishSwipe : undefined}
        onPointerCancel={canSwipe ? finishSwipe : undefined}
        className={`relative aspect-[3/4] w-full bg-[#F7F7F5] overflow-hidden select-none ${
          canSwipe ? 'touch-pan-y cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        {displayedImages.length > 0 ? (
          <div
            className={`flex h-full w-full ${
              isDragging ? '' : 'transition-transform duration-500 ease-out'
            }`}
            style={{
              transform: canSwipe
                ? `translateX(calc(-${activeImageIdx * 100}% + ${dragOffsetPx}px))`
                : 'translateX(0)',
            }}
          >
            {displayedImages.map((imgUrl, idx) => {
              const shouldRenderImage = Boolean(
                loadedSlides[idx] ||
                  idx === activeImageIdx ||
                  (isDragging && Math.abs(idx - activeImageIdx) <= 1)
              );
              return (
                <div
                  key={`${imgUrl}-${idx}`}
                  className="h-full w-full shrink-0 flex items-center justify-center"
                >
                  {!failedImages[idx] ? (
                    shouldRenderImage ? (
                      <img
                        src={optimizeImageUrl(imgUrl, 560)}
                        alt={`${product.name} ${displayedImages.length > 1 ? idx + 1 : ''}`}
                        draggable={false}
                        loading={prioritizeImage && idx === 0 ? 'eager' : 'lazy'}
                        decoding="async"
                        fetchPriority={prioritizeImage && idx === 0 ? 'high' : 'auto'}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedImages((prev) => ({ ...prev, [idx]: true }))
                        }
                        className={`h-full w-full object-contain ${
                          !canSwipe ? 'transition-transform duration-300 group-hover:scale-[1.02]' : ''
                        }`}
                      />
                    ) : (
                      <div className="h-full w-full bg-[#F7F7F5]" />
                    )
                  ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#ECECE8] to-[#DFDFD9] text-[#5C5E64] p-6 text-center">
                    <Shirt className="h-10 w-10 stroke-[1.5]" />
                    <span className="text-sm font-medium text-[#141518]">{product.name}</span>
                  </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#ECECE8] to-[#DFDFD9] text-[#5C5E64] p-6 text-center">
            <Shirt className="h-10 w-10 stroke-[1.5]" />
            <span className="text-sm font-medium text-[#141518]">{product.name}</span>
          </div>
        )}

        {canSwipe && (
          <>
            <button
              type="button"
              onClick={goToPrev}
              aria-label="الصورة السابقة"
              className="hidden sm:flex absolute left-2.5 top-1/2 -translate-y-1/2 h-8 w-8 items-center justify-center rounded-lg bg-white/85 text-[#141518] shadow-sm hover:bg-white transition-opacity opacity-0 group-hover:opacity-100"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={goToNext}
              aria-label="الصورة التالية"
              className="hidden sm:flex absolute right-2.5 top-1/2 -translate-y-1/2 h-8 w-8 items-center justify-center rounded-lg bg-white/85 text-[#141518] shadow-sm hover:bg-white transition-opacity opacity-0 group-hover:opacity-100"
            >
              <ChevronRight className="h-4 w-4" />
            </button>

            <div className="absolute bottom-2.5 inset-x-0 flex items-center justify-center gap-1.5 pointer-events-none">
              {displayedImages.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setActiveImageIdx(idx)}
                  aria-label={`صورة ${idx + 1}`}
                  className={`pointer-events-auto h-1.5 rounded-full transition-all ${
                    idx === activeImageIdx
                      ? 'w-5 bg-[#141518] ring-1 ring-white/80 shadow-sm'
                      : 'w-1.5 bg-[#141518]/30 ring-1 ring-white/70 hover:bg-[#141518]/60'
                  }`}
                />
              ))}
            </div>

            <span className="absolute top-2.5 left-2.5 rounded-md bg-[#141518]/70 px-2 py-0.5 text-[10px] font-semibold font-mono-num text-white">
              {activeImageIdx + 1} / {displayedImages.length}
            </span>
          </>
        )}
      </div>

      <div dir="rtl" className="flex flex-1 flex-col justify-between p-4 sm:p-5 gap-3.5 sm:gap-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs text-[#64676E]">
            <span className="tabular-nums">
              {totalStock > 0 ? `متوفر ${totalStock} قطعة` : 'نفذت الكمية'}
            </span>
          </div>

          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="text-sm sm:text-base font-semibold text-[#141518] leading-snug">
              {product.name}
            </h3>
            <span className="font-mono-num text-sm sm:text-base font-semibold text-[#141518] whitespace-nowrap shrink-0">
              {formatDzd(product.price)}
            </span>
          </div>

          <p className="text-xs sm:text-sm text-[#5C5E64] leading-relaxed line-clamp-2">
            {product.description}
          </p>
        </div>

        <div className="space-y-3 pt-2 border-t border-black/6">
          {availableColors.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#4A4C52]">الألوان المتوفرة:</span>
                {activeColor && (
                  <span className="text-xs font-semibold text-[#141518] tabular-nums">
                    {activeColor}
                    {product.colorStocks?.[activeColor] ? ` (${selectedColorTotal} قطعة)` : ''}
                  </span>
                )}
              </div>
              <div
                className="flex flex-wrap gap-1.5"
                role="radiogroup"
                aria-label={`ألوان ${product.name}`}
              >
                {availableColors.map((color) => {
                  const isColorSelected = selectedColor === color;
                  const colorCount = getProductColorTotalStock(product, color);
                  const hasPerColorMap = Boolean(product.colorStocks?.[color]);
                  const isOut = hasPerColorMap && colorCount <= 0;
                  return (
                    <button
                      key={color}
                      type="button"
                      disabled={isOut}
                      onClick={() => handleColorChange(color)}
                      className={`min-h-[34px] rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                        isOut
                          ? 'border-black/6 bg-[#F4F4F1] text-[#A0A3AA] line-through cursor-not-allowed'
                          : isColorSelected
                            ? 'border-[#141518] bg-[#141518] text-white'
                            : 'border-black/12 bg-[#FAF9F7] text-[#141518] hover:border-black/30'
                      }`}
                    >
                      {color}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#4A4C52]">المقاس:</span>
            <span className="text-[11px] sm:text-xs text-[#64676E] tabular-nums">
              {sizeStock > 0
                ? `المتبقي لمقاس ${selectedSize}: ${sizeStock}`
                : `مقاس ${selectedSize} غير متوفر`}
            </span>
          </div>

          <div
            className="grid grid-cols-5 gap-1.5 sm:gap-2"
            role="radiogroup"
            aria-label={`مقاسات ${product.name}`}
          >
            {SIZES.map((size) => {
              const available = getProductSizeStock(product, size, activeColor);
              const isSelected = selectedSize === size;
              return (
                <button
                  key={size}
                  type="button"
                  onClick={() => handleSizeChange(size)}
                  disabled={available === 0}
                  className={`min-h-[38px] sm:min-h-[40px] rounded-lg border text-[11px] sm:text-xs font-semibold font-display transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B48A5A] ${
                    available === 0
                      ? 'border-black/6 bg-[#F4F4F1] text-[#A0A3AA] line-through cursor-not-allowed'
                      : isSelected
                        ? 'border-[#141518] bg-[#141518] text-white'
                        : 'border-black/12 bg-white text-[#141518] hover:border-black/30'
                  }`}
                >
                  {size}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 pt-1">
            <div className="flex items-center border border-black/12 rounded-lg bg-[#F8F8F6] h-[44px] shrink-0">
              <button
                type="button"
                onClick={handleDecrement}
                disabled={sizeStock === 0 || quantity <= 1}
                aria-label="إنقاص الكمية"
                className="flex h-full w-9 sm:w-10 items-center justify-center text-[#141518] hover:bg-black/5 disabled:opacity-40 rounded-r-lg transition-colors"
              >
                <Minus className="h-3.5 w-3.5" />
              </button>
              <span className="w-7 sm:w-8 text-center text-sm font-semibold tabular-nums">
                {sizeStock === 0 ? 0 : quantity}
              </span>
              <button
                type="button"
                onClick={handleIncrement}
                disabled={sizeStock === 0 || quantity >= sizeStock}
                aria-label="زيادة الكمية"
                className="flex h-full w-9 sm:w-10 items-center justify-center text-[#141518] hover:bg-black/5 disabled:opacity-40 rounded-l-lg transition-colors"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={handleAdd}
              disabled={sizeStock === 0}
              className="flex-1 min-w-0 min-h-[44px] inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-lg bg-[#141518] px-3 sm:px-4 py-2.5 text-xs sm:text-sm font-semibold text-white transition-colors hover:bg-[#272930] disabled:bg-[#D4D5D9] disabled:text-[#787B82] disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B48A5A]"
            >
              <ShoppingBag className="h-4 w-4 shrink-0" />
              <span>{sizeStock === 0 ? 'نفذت الكمية' : 'أضف إلى السلة'}</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
});
