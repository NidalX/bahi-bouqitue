import { jsPDF } from 'jspdf';
import type { Order, OrderStatus } from '../types/store';
import { formatDzd } from './delivery';

const STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'طلب جديد',
  confirmed: 'مؤكد',
  shipping: 'قيد التوصيل',
  delivered: 'تم التسليم',
  rejected: 'مرفوض',
  cancelled: 'ملغى',
};

const PAGE_W = 1240;
const PAGE_H = 1754;
const MARGIN = 56;
const CONTENT_W = PAGE_W - MARGIN * 2;

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function createPageCanvas(): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('تعذر تهيئة محرك إنشاء ملف PDF');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  return { canvas, ctx };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export async function exportOrdersToPdf(orders: Order[]): Promise<string> {
  if (orders.length === 0) {
    throw new Error('لا توجد طلبات لتصديرها');
  }

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed with fallback system font
    }
  }

  const fontFamily = '"Cairo", "Segoe UI", Tahoma, Arial, sans-serif';
  const now = new Date();
  const dateLabel = now.toLocaleString('ar-DZ', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
  const activeRevenue = orders
    .filter((o) => o.status !== 'cancelled' && o.status !== 'rejected')
    .reduce((sum, o) => sum + Number(o.total || 0), 0);

  const pages: HTMLCanvasElement[] = [];
  let { canvas, ctx } = createPageCanvas();
  pages.push(canvas);

  const drawPageHeader = (pageCtx: CanvasRenderingContext2D, isFirst: boolean): number => {
    if (isFirst) {
      drawRoundedRect(pageCtx, MARGIN, MARGIN, CONTENT_W, 138, 16);
      pageCtx.fillStyle = '#141518';
      pageCtx.fill();

      pageCtx.direction = 'rtl';
      pageCtx.textAlign = 'right';
      pageCtx.fillStyle = '#E4BE8D';
      pageCtx.font = `bold 20px ${fontFamily}`;
      pageCtx.fillText('باهي بوتيك · BAHI BOUTIQUE', PAGE_W - MARGIN - 28, MARGIN + 44);

      pageCtx.fillStyle = '#FFFFFF';
      pageCtx.font = `bold 32px ${fontFamily}`;
      pageCtx.fillText('سجل طلبات المتجر', PAGE_W - MARGIN - 28, MARGIN + 92);

      pageCtx.textAlign = 'left';
      pageCtx.fillStyle = '#D1D5DB';
      pageCtx.font = `600 18px ${fontFamily}`;
      pageCtx.fillText(`تاريخ التصدير: ${dateLabel}`, MARGIN + 28, MARGIN + 46);
      pageCtx.fillText(`عدد الطلبات: ${orders.length}`, MARGIN + 28, MARGIN + 80);
      pageCtx.fillStyle = '#E4BE8D';
      pageCtx.font = `bold 20px ${fontFamily}`;
      pageCtx.fillText(`الإجمالي الفعّال: ${formatDzd(activeRevenue)}`, MARGIN + 28, MARGIN + 114);

      return MARGIN + 162;
    }

    pageCtx.direction = 'rtl';
    pageCtx.textAlign = 'right';
    pageCtx.fillStyle = '#141518';
    pageCtx.font = `bold 22px ${fontFamily}`;
    pageCtx.fillText('باهي بوتيك — متابعة سجل الطلبات', PAGE_W - MARGIN, MARGIN + 28);

    pageCtx.strokeStyle = '#E5E7EB';
    pageCtx.lineWidth = 2;
    pageCtx.beginPath();
    pageCtx.moveTo(MARGIN, MARGIN + 46);
    pageCtx.lineTo(PAGE_W - MARGIN, MARGIN + 46);
    pageCtx.stroke();

    return MARGIN + 68;
  };

  let cursorY = drawPageHeader(ctx, true);

  for (const ord of orders) {
    ctx.font = `500 20px ${fontFamily}`;
    const noteLines = ord.addressNote
      ? wrapText(ctx, `ملاحظة: ${ord.addressNote}`, CONTENT_W - 48)
      : [];

    const itemLines: string[] = [];
    for (const it of ord.items) {
      const colorPart = it.color ? ` · اللون: ${it.color}` : '';
      const line = `• ${it.productName} (${it.size}${colorPart}) × ${it.quantity} — ${formatDzd(
        it.unitPrice * it.quantity
      )}`;
      itemLines.push(...wrapText(ctx, line, CONTENT_W - 48));
    }

    const cardHeaderH = 54;
    const customerRowH = 66;
    const notesH = noteLines.length * 28;
    const itemsH = Math.max(1, itemLines.length) * 30 + 18;
    const totalsRowH = 50;
    const cardH = cardHeaderH + customerRowH + notesH + itemsH + totalsRowH + 22;

    if (cursorY + cardH > PAGE_H - MARGIN - 45) {
      const nextPage = createPageCanvas();
      canvas = nextPage.canvas;
      ctx = nextPage.ctx;
      pages.push(canvas);
      cursorY = drawPageHeader(ctx, false);
    }

    // Card outer border
    drawRoundedRect(ctx, MARGIN, cursorY, CONTENT_W, cardH, 12);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#D4D4D8';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Card header strip
    drawRoundedRect(ctx, MARGIN, cursorY, CONTENT_W, cardHeaderH, 12);
    ctx.fillStyle = '#FAF9F7';
    ctx.fill();
    ctx.fillRect(MARGIN, cursorY + cardHeaderH - 12, CONTENT_W, 12);
    ctx.strokeStyle = '#E5E7EB';
    ctx.beginPath();
    ctx.moveTo(MARGIN, cursorY + cardHeaderH);
    ctx.lineTo(PAGE_W - MARGIN, cursorY + cardHeaderH);
    ctx.stroke();

    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#141518';
    ctx.font = `bold 22px ${fontFamily}`;
    ctx.fillText(`طلب ${ord.orderNumber}`, PAGE_W - MARGIN - 22, cursorY + 35);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#4A4C52';
    ctx.font = `600 18px ${fontFamily}`;
    const createdStr = ord.createdAt
      ? new Date(ord.createdAt).toLocaleString('ar-DZ', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '';
    ctx.fillText(
      `الحالة: ${STATUS_LABELS[ord.status] || ord.status}  |  ${createdStr}`,
      MARGIN + 22,
      cursorY + 35
    );

    let y = cursorY + cardHeaderH + 30;

    // Customer & Wilaya row
    ctx.textAlign = 'right';
    ctx.fillStyle = '#141518';
    ctx.font = `bold 20px ${fontFamily}`;
    ctx.fillText(`الزبون: ${ord.customerName}  (${ord.customerPhone})`, PAGE_W - MARGIN - 22, y);

    y += 30;
    ctx.fillStyle = '#4A4C52';
    ctx.font = `500 19px ${fontFamily}`;
    const deliveryLabel = ord.deliveryType === 'home' ? 'توصيل للمنزل' : 'استلام من المكتب';
    ctx.fillText(
      `الوجهة: ${ord.wilayaCode} ${ord.wilayaName} — ${ord.municipality}  |  ${ord.officeName} (${deliveryLabel})`,
      PAGE_W - MARGIN - 22,
      y
    );

    for (const nl of noteLines) {
      y += 28;
      ctx.fillStyle = '#6B7280';
      ctx.font = `500 18px ${fontFamily}`;
      ctx.fillText(nl, PAGE_W - MARGIN - 22, y);
    }

    y += 18;
    ctx.strokeStyle = '#F3F4F6';
    ctx.beginPath();
    ctx.moveTo(MARGIN + 20, y);
    ctx.lineTo(PAGE_W - MARGIN - 20, y);
    ctx.stroke();

    for (const il of itemLines) {
      y += 30;
      ctx.fillStyle = '#141518';
      ctx.font = `500 19px ${fontFamily}`;
      ctx.fillText(il, PAGE_W - MARGIN - 22, y);
    }

    y += 22;
    ctx.strokeStyle = '#E5E7EB';
    ctx.beginPath();
    ctx.moveTo(MARGIN + 20, y);
    ctx.lineTo(PAGE_W - MARGIN - 20, y);
    ctx.stroke();

    y += 30;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#4A4C52';
    ctx.font = `600 18px ${fontFamily}`;
    ctx.fillText(
      `المنتجات: ${formatDzd(ord.subtotal)}  +  التوصيل: ${formatDzd(ord.deliveryFee)}`,
      PAGE_W - MARGIN - 22,
      y
    );

    ctx.textAlign = 'left';
    ctx.fillStyle = '#141518';
    ctx.font = `bold 22px ${fontFamily}`;
    ctx.fillText(`الإجمالي: ${formatDzd(ord.total)}`, MARGIN + 22, y);

    cursorY += cardH + 18;
  }

  // Page numbers
  pages.forEach((pg, index) => {
    const pCtx = pg.getContext('2d');
    if (!pCtx) return;
    pCtx.direction = 'rtl';
    pCtx.textAlign = 'center';
    pCtx.fillStyle = '#6B7280';
    pCtx.font = `600 16px ${fontFamily}`;
    pCtx.fillText(`صفحة ${index + 1} من ${pages.length}`, PAGE_W / 2, PAGE_H - 22);
  });

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  pages.forEach((pg, index) => {
    if (index > 0) pdf.addPage();
    const imgData = pg.toDataURL('image/jpeg', 0.92);
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
  });

  const stamp = now.toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const filename = `bahi-boutique-orders-${stamp}.pdf`;
  pdf.save(filename);
  return filename;
}
