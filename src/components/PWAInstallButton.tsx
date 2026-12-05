import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowGuide(false);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        title="تثبيت اختصار لوحة الإدارة كتطبيق على الهاتف"
        className={
          compact
            ? 'inline-flex items-center gap-1 rounded-lg border border-[#D2A773]/60 bg-[#FDF8F1] px-2.5 py-1.5 text-[11px] font-semibold text-[#141518] hover:bg-[#F5E9D6] whitespace-nowrap cursor-pointer'
            : 'inline-flex items-center gap-1.5 rounded-lg border border-[#D2A773]/60 bg-[#FDF8F1] px-3 py-2 text-xs font-semibold text-[#141518] hover:bg-[#F5E9D6] whitespace-nowrap transition-colors cursor-pointer'
        }
      >
        {isInstallable ? (
          <Download className="h-3.5 w-3.5 text-[#946B3B] shrink-0" />
        ) : (
          <Smartphone className="h-3.5 w-3.5 text-[#946B3B] shrink-0" />
        )}
        <span>{compact ? 'اختصار أندرويد' : 'تثبيت تطبيق الإدارة'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="تثبيت تطبيق لوحة الإدارة"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white border border-black/10 p-6 shadow-2xl space-y-4 text-right"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#141518] text-[#D2A773]">
                  <Smartphone className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#141518]">تثبيت اختصار لوحة الإدارة</h3>
                  <p className="text-[11px] text-[#64676E]">يفتح مباشرة كتطبيق مستقل بدون شريط المتصفح</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="إغلاق"
                className="rounded-lg p-1.5 text-[#5C5E64] hover:bg-black/5 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="space-y-2 text-xs text-[#3C3E44] leading-relaxed list-decimal pr-4">
                <li>
                  افتح صفحة الإدارة في متصفح <strong>Safari</strong> على الآيفون.
                </li>
                <li>
                  اضغط على زر <strong>المشاركة (Share)</strong> أسفل الشاشة.
                </li>
                <li>
                  اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم اضغط{' '}
                  <strong>إضافة</strong>.
                </li>
              </ol>
            ) : (
              <ol className="space-y-2 text-xs text-[#3C3E44] leading-relaxed list-decimal pr-4">
                <li>
                  افتح رابط لوحة الإدارة في متصفح <strong>Chrome</strong> على هاتف أندرويد (في تبويب
                  عادي وليس التصفح الخفي).
                </li>
                <li>
                  اضغط على قائمة المتصفح (<strong>⋮</strong>) أعلى الشاشة.
                </li>
                <li>
                  اختر <strong>تثبيت التطبيق (Install app)</strong> أو{' '}
                  <strong>الإضافة إلى الشاشة الرئيسية</strong> ليظهر كأيقونة تطبيق على شاشة هاتفك.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full min-h-[42px] rounded-lg bg-[#141518] text-white text-xs font-semibold hover:bg-[#272930] transition-colors cursor-pointer"
            >
              فهمت، إغلاق
            </button>
          </div>
        </div>
      )}
    </>
  );
}
