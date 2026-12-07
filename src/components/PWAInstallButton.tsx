import { useState } from 'react';
import { Check, Copy, Download, ExternalLink, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isInAppBrowser, isInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  const currentUrl = typeof window !== 'undefined' ? window.location.origin : '';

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

  const handleCopyUrl = async () => {
    if (!currentUrl || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(currentUrl);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2200);
    } catch {
      // Ignore clipboard permission errors
    }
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
                  <p className="text-[11px] text-[#64676E]">
                    يفتح مباشرة كتطبيق مستقل بدون شريط المتصفح
                  </p>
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

            {isInAppBrowser || isInIframe ? (
              <div className="rounded-xl bg-[#FDF8F1] border border-[#D2A773] p-3 text-xs text-[#7A5326] space-y-2 leading-relaxed">
                <p className="font-bold">
                  {isInAppBrowser
                    ? 'أنت تفتح الصفحة من متصفح داخلي (مثل واتساب أو فيسبوك/إنستغرام)'
                    : 'الصفحة مفتوحة داخل نافذة معاينة'}
                </p>
                <p>
                  المتصفح الداخلي لا يظهر زر «تثبيت التطبيق». انسخ الرابط وافتحه مباشرة في متصفح{' '}
                  <strong>Chrome</strong> الأصلي ثم أضفه للشاشة الرئيسية:
                </p>
                <div className="flex flex-wrap gap-2 pt-1">
                  {currentUrl && (
                    <a
                      href={currentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-[#141518] text-white px-3 py-1.5 text-[11px] font-semibold"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>فتح في تبويب مستقل</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="inline-flex items-center gap-1 rounded-lg border border-black/15 bg-white text-[#141518] px-3 py-1.5 text-[11px] font-semibold cursor-pointer"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#1E6F4E]" />
                        <span>تم النسخ</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>نسخ الرابط</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : isIOS ? (
              <ol className="space-y-2 text-xs text-[#3C3E44] leading-relaxed list-decimal pr-4">
                <li>
                  افتح رابط لوحة الإدارة في متصفح <strong>Safari</strong> على الآيفون.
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
              <div className="space-y-3">
                <ol className="space-y-2 text-xs text-[#3C3E44] leading-relaxed list-decimal pr-4">
                  <li>
                    تأكد من فتح الرابط مباشرة في متصفح <strong>Chrome</strong> (تبويب عادي وليس
                    التصفح الخفي، وليس من داخل واتساب أو فيسبوك).
                  </li>
                  <li>
                    اضغط على قائمة المتصفح (<strong>⋮</strong>) أعلى الشاشة.
                  </li>
                  <li>
                    اختر <strong>الإضافة إلى الشاشة الرئيسية</strong> ← ثم <strong>تثبيت</strong>{' '}
                    أو <strong>إنشاء اختصار</strong> ليظهر كأيقونة مباشرة على شاشة الهاتف.
                  </li>
                </ol>
                {currentUrl && (
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="w-full min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-black/14 bg-[#FAF9F7] text-[#141518] text-xs font-semibold hover:bg-black/5 cursor-pointer"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#1E6F4E]" />
                        <span>تم نسخ رابط لوحة الإدارة</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>نسخ رابط لوحة الإدارة لفتحه في Chrome</span>
                      </>
                    )}
                  </button>
                )}
              </div>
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
