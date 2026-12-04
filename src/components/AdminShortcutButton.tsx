import { Download } from 'lucide-react';

const DEFAULT_ADMIN_URL = 'https://bahi-boutique.vercel.app/admin';

interface AdminShortcutButtonProps {
  compact?: boolean;
  onDownloaded?: (message: string) => void;
}

function getAdminDirectUrl(): string {
  const configured = String(import.meta.env.VITE_ADMIN_URL || '').trim();
  return configured || DEFAULT_ADMIN_URL;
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

  const handleDownloadShortcut = () => {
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

    onDownloaded?.('تم تنزيل اختصار الإدارة — افتح الملف للدخول إلى لوحة الإدارة مباشرة');
  };

  return (
    <button
      type="button"
      onClick={handleDownloadShortcut}
      title={`تنزيل ملف اختصار يفتح ${adminUrl} مباشرة`}
      className={
        compact
          ? 'inline-flex items-center gap-1 rounded-lg border border-[#D2A773]/60 bg-[#FDF8F1] px-2.5 py-1.5 text-[11px] font-semibold text-[#141518] hover:bg-[#F5E9D6] whitespace-nowrap cursor-pointer'
          : 'inline-flex items-center gap-1.5 rounded-lg border border-[#D2A773]/60 bg-[#FDF8F1] px-3 py-2 text-xs font-semibold text-[#141518] hover:bg-[#F5E9D6] whitespace-nowrap transition-colors cursor-pointer'
      }
    >
      <Download className="h-3.5 w-3.5 text-[#946B3B] shrink-0" />
      <span>{compact ? 'تنزيل اختصار' : 'تنزيل اختصار الإدارة'}</span>
    </button>
  );
}
