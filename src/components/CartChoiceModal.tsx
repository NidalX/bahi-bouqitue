import { ArrowLeft, CheckCircle2, ShoppingBag, X } from 'lucide-react';
import type { Product, SizeKey } from '../types/store';
import { optimizeImageUrl } from '../utils/cloudinary';
import { formatDzd } from '../utils/delivery';

interface CartChoiceModalProps {
  addedItem: {
    product: Product;
    size: SizeKey;
    color?: string;
    quantity: number;
  } | null;
  cartTotalCount: number;
  cartSubtotal: number;
  onContinueShopping: () => void;
  onBuyNow: () => void;
}

export function CartChoiceModal({
  addedItem,
  cartTotalCount,
  cartSubtotal,
  onContinueShopping,
  onBuyNow,
}: CartChoiceModalProps) {
  if (!addedItem) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-choice-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white border border-black/10 p-4 sm:p-6 shadow-2xl space-y-4 sm:space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[#141518]">
            <CheckCircle2 className="h-5 w-5 text-[#1E6F4E] shrink-0" />
            <h2 id="cart-choice-title" className="text-base sm:text-lg font-bold">
              تمت الإضافة إلى سلة المشتريات
            </h2>
          </div>
          <button
            type="button"
            onClick={onContinueShopping}
            aria-label="إغلاق"
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[#5C5E64] hover:bg-black/5 transition-colors shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center gap-3 sm:gap-4 rounded-xl bg-[#F6F6F4] p-3 sm:p-3.5 border border-black/6">
          <img
            src={optimizeImageUrl(addedItem.product.image, 200)}
            alt={addedItem.product.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="h-14 w-14 sm:h-16 sm:w-16 rounded-lg object-contain bg-white border border-black/6 shrink-0"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-sm font-semibold text-[#141518] truncate">{addedItem.product.name}</p>
            <p className="text-xs text-[#64676E] tabular-nums">
              المقاس: {addedItem.size}
              {addedItem.color ? ` · اللون: ${addedItem.color}` : ''} · الكمية: {addedItem.quantity}
            </p>
            <p className="font-mono-num text-sm font-semibold text-[#141518]">
              {formatDzd(addedItem.product.price * addedItem.quantity)}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between text-sm text-[#4A4C52] px-1">
          <span>إجمالي السلة ({cartTotalCount} قطع):</span>
          <span className="font-mono-num font-bold text-[#141518]">{formatDzd(cartSubtotal)}</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            onClick={onBuyNow}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#141518] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#272930] transition-colors whitespace-nowrap"
          >
            <ShoppingBag className="h-4 w-4 shrink-0" />
            <span>شراء الآن</span>
          </button>
          <button
            type="button"
            onClick={onContinueShopping}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-lg border border-black/15 bg-white px-4 py-2.5 text-sm font-semibold text-[#141518] hover:bg-[#F6F6F4] transition-colors whitespace-nowrap"
          >
            <span>متابعة التسوق</span>
            <ArrowLeft className="h-4 w-4 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
}
