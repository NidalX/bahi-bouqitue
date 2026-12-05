import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';

const DEFAULT_ADMIN_URL = 'https://bahi-admin.vercel.app/';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface AdminShortcutButtonProps {
  compact?: boolean;
  onDownloaded?: (message: string) => void;
}

function getAdminDirectUrl(): string {
  const configured = String(import.meta.env.VITE_ADMIN_URL || '').trim();
  if (configured) return configured;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin;
  }
  return DEFAULT_ADMIN_URL;
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildShortcutHtml(adminUrl: string): string {
  const safeUrlAttr = escapeHtmlAttr(adminUrl);
  const safeUrlJson = JSON.stringify(adminUrl);
  return `<!doctype html>
<html lang="ar" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="refresh" content="0; url=${safeUrlAttr}" />
    <title>اختصار إدارة باهي بوتيك</title>
    <script>
      window.location.replace(${safeUrlJson});
    </script>
  </head>
  <body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#141518;color:#ffffff;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:24px;">
    <div style="max-width:380px;">
      <p style="font-size:16px;font-weight:700;margin:0 0 12px;">إدارة باهي بوتيك</p>
      <p style="font-size:13px;color:rgba(255,255,255,0.75);margin:0 0 20px;">جاري فتح لوحة الإدارة مباشرة...</p>
      <a href="${safeUrlAttr}" style="display:inline-block;padding:12px 24px;border-radius:10px;background:#D2A773;color:#141518;font-size:13px;font-weight:700;text-decoration:none;">
        الدخول إلى لوحة الإدارة
      </a>
    </div>
  </body>
</html>
`;
}

export function AdminShortcutButton({
  compact = false,
  onDownloaded,
}: AdminShortcutButtonProps) {
  const adminUrl = getAdminDirectUrl();
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  const canShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone ===
        true;
    setIsInstalled(standalone);

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setShowGuide(false);
      onDownloaded?.('تم تثبيت اختصار إدارة باهي على شاشة هاتفك الرئيسية');
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener(
        'beforeinstallprompt',
        handleBeforeInstallPrompt
      );
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [onDownloaded]);

  if (isInstalled) {
    return null;
  }

  const handleInstallOrOpenGuide = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          setIsInstalled(true);
          setDeferredPrompt(null);
          onDownloaded?.('تم إضافة اختصار الإدارة إلى شاشة هاتفك الرئيسية');
          return;
        }
      } catch {
        // Fallback to manual Android guide modal
      }
    }
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(adminUrl);
      setCopied(true);
      onDownloaded?.('تم نسخ رابط لوحة الإدارة للهاتف');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleShareUrl = async () => {
    if (!canShare) return;
    try {
      await navigator.share({
        title: 'إدارة باهي بوتيك',
        text: 'رابط لوحة تحكم إدارة باهي بوتيك',
        url: adminUrl,
      });
    } catch {
      // User dismissed share sheet
    }
  };

  const handleDownloadDesktopShortcut = () => {
    const html = buildShortcutHtml(adminUrl);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);

    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = 'bahi-admin-shortcut.html';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);

    setTimeout(() => {
      URL.revokeObjectURL(objectUrl);
    }, 1000);

    onDownloaded?.('تم تنزيل ملف اختصار الكمبيوتر');
  };

  const guideModal =
    showGuide && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-4"
            dir="rtl"
            onClick={() => setShowGuide(false)}
          >
            <div
              className="w-full max-w-md rounded-2xl bg-white border border-black/10 p-5 sm:p-6 shadow-2xl space-y-4 text-right"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-xl bg-[#141518] text-[#D2A773] flex items-center justify-center shrink-0">
                    <Smartphone className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <h3 className="text-sm sm:text-base font-bold text-[#141518]">
                      اختصار الإدارة لهاتف أندرويد
                    </h3>
                    <p className="text-[11px] text-[#64676E]">
                      أضف أيقونة الإدارة مباشرة إلى الشاشة الرئيسية لهاتفك
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="rounded-lg p-1.5 text-[#64676E] hover:bg-black/5 cursor-pointer"
                  aria-label="إغلاق"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-xl border border-black/10 bg-[#F8F8F6] p-3 flex items-center justify-between gap-2">
                <code
                  dir="ltr"
                  className="text-xs font-mono text-[#141518] truncate select-all"
                >
                  {adminUrl}
                </code>
                <button
                  type="button"
                  onClick={handleCopyUrl}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#141518] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#272930] shrink-0 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[#D2A773]" />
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

              <div className="rounded-xl border border-[#D2A773]/40 bg-[#FDF8F1] p-3.5 space-y-2 text-xs text-[#2B2D33] leading-relaxed">
                <p className="font-bold text-[#141518]">
                  خطوات التثبيت على أندرويد (Chrome):
                </p>
                <ol className="space-y-1.5 list-decimal list-inside">
                  <li>
                    افتح الرابط{' '}
                    <span dir="ltr" className="font-mono font-semibold">
                      bahi-admin.vercel.app
                    </span>{' '}
                    في متصفح Chrome على هاتفك.
                  </li>
                  <li>
                    اضغط على زر القائمة <strong dir="ltr">(⋮)</strong> في أعلى
                    المتصفح.
                  </li>
                  <li>
                    اختر <strong>الإضافة إلى الشاشة الرئيسية</strong> (أو{' '}
                    <strong>تثبيت التطبيق</strong>) ثم أكد بالإضافة.
                  </li>
                </ol>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={adminUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#141518] px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-[#272930]"
                >
                  <ExternalLink className="h-3.5 w-3.5 text-[#D2A773]" />
                  <span>فتح الرابط في المتصفح</span>
                </a>
                {canShare && (
                  <button
                    type="button"
                    onClick={handleShareUrl}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-black/14 bg-white px-3.5 py-2.5 text-xs font-semibold text-[#141518] hover:bg-[#F6F6F4] cursor-pointer"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>مشاركة الرابط</span>
                  </button>
                )}
              </div>

              <div className="pt-1 border-t border-black/8 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleDownloadDesktopShortcut}
                  className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#64676E] hover:text-[#141518] cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>تنزيل ملف اختصار للكمبيوتر (.html)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold text-[#4A4C52] hover:bg-black/5 cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={handleInstallOrOpenGuide}
        title={`إضافة اختصار ${adminUrl} على هاتف أندرويد`}
        className={
          compact
            ? 'inline-flex items-center gap-1 rounded-lg border border-[#D2A773]/60 bg-[#FDF8F1] px-2.5 py-1.5 text-[11px] font-semibold text-[#141518] hover:bg-[#F5E9D6] whitespace-nowrap cursor-pointer'
            : 'inline-flex items-center gap-1.5 rounded-lg border border-[#D2A773]/60 bg-[#FDF8F1] px-3 py-2 text-xs font-semibold text-[#141518] hover:bg-[#F5E9D6] whitespace-nowrap transition-colors cursor-pointer'
        }
      >
        <Smartphone className="h-3.5 w-3.5 text-[#946B3B] shrink-0" />
        <span>{compact ? 'اختصار أندرويد' : 'اختصار الهاتف (أندرويد)'}</span>
      </button>
      {guideModal}
    </>
  );
}
