import { BillState, PersonBreakdown } from '@/lib/types';
import { downloadBlob, safeFileName, STATUS_LABELS } from '@/lib/bill-helpers';
import { buildLocalQrProxyPath } from '@/lib/promptpay';
import { fmt } from '@/lib/utils';

interface BillCalcResult {
  rows: PersonBreakdown[];
  summary: {
    activePeople: number;
    itemCount: number;
    rawSubTotal: number;
    serviceCharge: number;
    taxCharge: number;
    overallDiscount: number;
    grandTotal: number;
  };
}

const FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';

function dataUrlToImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const parts = dataUrl.split(';base64,');
  const contentType = parts[0].split(':')[1];
  const raw = window.atob(parts[1]);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) {
    bytes[i] = raw.charCodeAt(i);
  }
  return new Blob([bytes], { type: contentType });
}

async function loadQrImage(
  promptPayNumber: string | undefined,
  amount?: number
): Promise<HTMLImageElement | null> {
  const proxyUrl = buildLocalQrProxyPath(promptPayNumber, amount);
  if (!proxyUrl) return null;

  try {
    const res = await fetch(proxyUrl, { credentials: 'same-origin' });
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    return await dataUrlToImage(dataUrl);
  } catch (err) {
    console.error('Failed to load QR image', err);
    return null;
  }
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number
): number {
  const words = text.split(' ');
  let line = '';
  let currentY = y;

  for (let i = 0; i < words.length; i += 1) {
    const testLine = `${line}${words[i]} `;
    if (ctx.measureText(testLine).width > maxWidth && i > 0) {
      ctx.fillText(line.trim(), x, currentY);
      line = `${words[i]} `;
      currentY += lineHeight;
    } else {
      line = testLine;
    }
  }

  if (line.trim()) {
    ctx.fillText(line.trim(), x, currentY);
    currentY += lineHeight;
  }
  return currentY;
}

function drawHeaderAndSummary(
  ctx: CanvasRenderingContext2D,
  width: number,
  padding: number,
  titleLabel: string,
  state: BillState,
  result: BillCalcResult
) {
  ctx.fillStyle = '#2563eb';
  ctx.beginPath();
  ctx.roundRect(24, 24, width - 48, 170, 28);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 24px ${FONT_STACK}`;
  ctx.fillText(titleLabel, padding + 10, 82);

  ctx.font = `800 44px ${FONT_STACK}`;
  ctx.fillText(state.name || 'ไม่ระบุชื่อบิล', padding + 10, 140);

  ctx.font = `400 22px ${FONT_STACK}`;
  const statusText = STATUS_LABELS[state.status || 'draft'];
  const ownerText = state.ownerName || 'ไม่ระบุ';
  ctx.fillText(
    `วันที่: ${state.eventDate || '-'}  •  เจ้าของบิล: ${ownerText}  •  สถานะ: ${statusText}`,
    padding + 10,
    180
  );

  const boxY = 220;
  const boxW = (width - padding * 2 - 24) / 4;
  const summaryItems = [
    { label: 'จำนวนคน', value: String(result.summary.activePeople) },
    { label: 'จำนวนรายการ', value: String(result.summary.itemCount) },
    { label: 'ยอดรวมก่อนคำนวณ', value: fmt(result.summary.rawSubTotal) },
    { label: 'ยอดรวมสุทธิ', value: fmt(result.summary.grandTotal) },
  ];

  summaryItems.forEach((s, i) => {
    const x = padding + i * (boxW + 8);
    ctx.fillStyle = '#f8fbff';
    ctx.beginPath();
    ctx.roundRect(x, boxY, boxW, 120, 22);
    ctx.fill();
    ctx.strokeStyle = '#dbeafe';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = `500 18px ${FONT_STACK}`;
    ctx.fillText(s.label, x + 18, boxY + 36);

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 30px ${FONT_STACK}`;
    ctx.fillText(s.value, x + 18, boxY + 84);
  });
}

export async function exportSummaryPng(state: BillState, result: BillCalcResult): Promise<void> {
  const width = 1400;
  const padding = 44;
  const rowHeight = 44;
  const rowsHeight = Math.max(result.rows.length, 1) * rowHeight + 120;
  const ppHeight = state.promptPayNumber ? 280 : 0;
  const imgHeight = state.attachedImage ? 280 : 0;
  const height = 400 + rowsHeight + ppHeight + imgHeight + 80;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available');

  ctx.fillStyle = '#f5f7fb';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(24, 24, width - 48, height - 48, 28);
  ctx.fill();

  drawHeaderAndSummary(ctx, width, padding, 'สรุปผลบิล', state, result);

  const tableY = 380;
  ctx.fillStyle = '#111827';
  ctx.font = `800 26px ${FONT_STACK}`;
  ctx.fillText('สรุปยอดต่อคน', padding, tableY);

  result.rows.forEach((row, idx) => {
    const y = tableY + 56 + idx * rowHeight;
    const person = state.people.find((p) => p.id === row.personId);
    const paidLabel = person?.isPaid ? ' (จ่ายแล้ว)' : '';

    ctx.fillStyle = '#111827';
    ctx.font = `700 18px ${FONT_STACK}`;
    ctx.fillText(`${row.name}${paidLabel}`, padding, y);

    ctx.fillStyle = '#6b7280';
    ctx.font = `400 16px ${FONT_STACK}`;
    wrapText(
      ctx,
      `กองกลาง ${fmt(row.shared)} • Tier ${fmt(row.weighted)} • ส่วนตัว ${fmt(row.personal)}`,
      padding + 260,
      y,
      width - 580,
      20
    );

    ctx.fillStyle = '#111827';
    ctx.font = `800 18px ${FONT_STACK}`;
    ctx.fillText(fmt(row.total), width - padding - 160, y);
  });

  let footerY = tableY + 74 + result.rows.length * rowHeight + 40;
  ctx.fillStyle = '#111827';
  ctx.font = `800 24px ${FONT_STACK}`;
  ctx.fillText('ข้อมูลเพิ่มเติม', padding, footerY);
  footerY += 20;

  if (state.promptPayNumber) {
    ctx.fillStyle = '#64748b';
    ctx.font = `400 18px ${FONT_STACK}`;
    ctx.fillText(`พร้อมเพย์ส่วนกลาง: ${state.promptPayNumber}`, padding, footerY + 28);

    const genericQr = await loadQrImage(state.promptPayNumber);
    if (genericQr) {
      const qrSize = 180;
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.roundRect(padding, footerY + 50, qrSize + 24, qrSize + 24, 18);
      ctx.fill();
      ctx.drawImage(genericQr, padding + 12, footerY + 62, qrSize, qrSize);
    }
    footerY += 250;
  }

  if (state.attachedImage) {
    ctx.fillStyle = '#64748b';
    ctx.font = `400 18px ${FONT_STACK}`;
    ctx.fillText('แนบรูปประกอบอ้างอิง', padding, footerY + 28);

    const attachImg = await dataUrlToImage(state.attachedImage);
    const imgSize = 180;
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(padding, footerY + 50, imgSize + 24, imgSize + 24, 18);
    ctx.fill();
    ctx.drawImage(attachImg, padding + 12, footerY + 62, imgSize, imgSize);
  }

  ctx.fillStyle = '#94a3b8';
  ctx.font = `400 16px ${FONT_STACK}`;
  ctx.fillText(`ส่งออกเมื่อ ${new Date().toLocaleString('th-TH')}`, padding, height - 40);

  downloadBlob(dataUrlToBlob(canvas.toDataURL('image/png')), safeFileName(state.name, 'summary.png'));
}

export async function exportDetailedPng(state: BillState, result: BillCalcResult): Promise<void> {
  const width = 1400;
  const padding = 44;
  const headerHeight = 360;

  const rowRenderData = await Promise.all(
    result.rows.map(async (row) => {
      const qrImg =
        state.promptPayNumber && row.total > 0
          ? await loadQrImage(state.promptPayNumber, row.total)
          : null;
      const textHeight = 60 + row.details.length * 32 + 40;
      const minHeight = qrImg ? 220 : 120;
      return { row, qrImg, height: Math.max(textHeight, minHeight) };
    })
  );

  const rowsTotalHeight = rowRenderData.reduce((sum, item) => sum + item.height + 24, 0);
  const footerHeight = state.attachedImage ? 320 : 120;
  const height = headerHeight + rowsTotalHeight + footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas not available');

  ctx.fillStyle = '#f5f7fb';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(24, 24, width - 48, height - 48, 28);
  ctx.fill();

  drawHeaderAndSummary(ctx, width, padding, 'บิลแจกแจงรายละเอียดและสแกนจ่าย', state, result);

  const tableStartY = 390;
  ctx.fillStyle = '#111827';
  ctx.font = `800 28px ${FONT_STACK}`;
  ctx.fillText('รายละเอียดและ QR จ่ายเงินรายบุคคล', padding, tableStartY);

  let currentY = tableStartY + 30;
  const maxTextWidth = width - padding * 2 - 300;

  rowRenderData.forEach(({ row, qrImg, height: rowBoxHeight }) => {
    ctx.fillStyle = '#fafcff';
    ctx.beginPath();
    ctx.roundRect(padding, currentY, width - padding * 2, rowBoxHeight, 16);
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.stroke();

    const person = state.people.find((p) => p.id === row.personId);
    const nameText = row.name + (person?.isPaid ? ' (จ่ายแล้ว)' : '');

    ctx.fillStyle = '#1e3a8a';
    ctx.textAlign = 'left';
    ctx.font = `800 24px ${FONT_STACK}`;
    ctx.fillText(nameText, padding + 30, currentY + 44);

    ctx.fillStyle = '#475569';
    ctx.font = `400 18px ${FONT_STACK}`;
    let detailY = currentY + 82;
    row.details.forEach((detail) => {
      ctx.fillText(`• ${detail}`, padding + 30, detailY, maxTextWidth);
      detailY += 32;
    });

    const rightX = width - padding - 30;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 32px ${FONT_STACK}`;
    ctx.fillText(`${fmt(row.total)} บาท`, rightX, currentY + 48);

    if (qrImg) {
      const qrSize = 130;
      ctx.drawImage(qrImg, rightX - qrSize, currentY + 65, qrSize, qrSize);
      ctx.fillStyle = '#64748b';
      ctx.font = `500 14px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.fillText('สแกนจ่าย', rightX - qrSize / 2, currentY + 65 + qrSize + 22);
    } else if (row.total > 0 && !state.promptPayNumber) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = `400 16px ${FONT_STACK}`;
      ctx.fillText('ไม่มีพร้อมเพย์', rightX, currentY + 120);
    }

    currentY += rowBoxHeight + 24;
  });

  let footerY = currentY + 20;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#111827';
  ctx.font = `800 24px ${FONT_STACK}`;
  ctx.fillText('ข้อมูลเพิ่มเติม', padding, footerY);
  footerY += 30;
  ctx.fillStyle = '#64748b';
  ctx.font = `400 18px ${FONT_STACK}`;

  if (state.attachedImage) {
    ctx.fillText('แนบรูปประกอบอ้างอิง', padding, footerY);
    const attachImg = await dataUrlToImage(state.attachedImage);
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.roundRect(padding, footerY + 20, 224, 224, 18);
    ctx.fill();
    ctx.drawImage(attachImg, padding + 12, footerY + 32, 200, 200);
  } else {
    ctx.fillText(
      state.promptPayNumber
        ? `หมายเลขพร้อมเพย์ส่วนกลาง: ${state.promptPayNumber}`
        : 'ไม่มีรูปแนบหรือหมายเลขพร้อมเพย์',
      padding,
      footerY
    );
  }

  ctx.fillStyle = '#94a3b8';
  ctx.font = `400 16px ${FONT_STACK}`;
  ctx.fillText(`สร้างข้อมูลเมื่อ ${new Date().toLocaleString('th-TH')}`, padding, height - 40);

  downloadBlob(
    dataUrlToBlob(canvas.toDataURL('image/png')),
    safeFileName(state.name, 'detailed.png')
  );
}
