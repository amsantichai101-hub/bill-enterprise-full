'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { demoState } from '@/data/demo';
import { calculateBill, getNetItemTotal } from '@/lib/calc';
import { saveBill } from '@/lib/repo';
import { BillState, Category, DrinkTier, Item, Person, SplitMode, BillStatus } from '@/lib/types';
import { clone, fmt, uid } from '@/lib/utils';
import ShareButton from './ShareButton';

const categories: Category[] = ['food', 'drink', 'mixer', 'shared', 'personal'];
const splitModes: SplitMode[] = ['all', 'selected', 'owner', 'weighted-tier', 'none'];
const drinkTiers: DrinkTier[] = ['none', 'low', 'mid', 'high', 'heavy'];
const billStatuses: BillStatus[] = ['draft', 'calculated', 'sent', 'pending', 'paid'];

const categoryLabels: Record<Category, string> = {
  food: 'อาหาร',
  drink: 'เครื่องดื่ม',
  mixer: 'มิกเซอร์',
  shared: 'กองกลาง',
  personal: 'ส่วนตัว',
};

const splitModeLabels: Record<SplitMode, string> = {
  all: 'หารทุกคน',
  selected: 'เลือกเฉพาะคน',
  owner: 'เฉพาะเจ้าของ',
  'weighted-tier': 'ตามระดับการดื่ม',
  none: 'ไม่ต้องหาร',
};

const drinkTierLabels: Record<DrinkTier, string> = {
  none: 'ไม่ดื่ม',
  low: 'น้อย',
  mid: 'ปานกลาง',
  high: 'มาก',
  heavy: 'มากเป็นพิเศษ',
};

const statusLabels: Record<BillStatus, string> = {
  draft: 'ร่าง / กำลังทำ',
  calculated: 'คิดเงินแล้ว',
  sent: 'ส่งบิลแล้ว',
  pending: 'รอเก็บเงิน',
  paid: 'เก็บเงินเรียบร้อยแล้ว',
};

function emptyPerson(): Person {
  // เพิ่มค่าเริ่มต้น isPaid
  return { id: uid(), name: '', active: true, drinkTier: 'mid', isPaid: false } as unknown as Person;
}

function emptyItem(): Item {
  return {
    id: uid(),
    name: '',
    category: 'food',
    qty: 1,
    unitPrice: 0,
    discountPercent: 0,
    splitMode: 'all',
    participantIds: [],
  };
}

function todayString() {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function newBlankBill(): BillState {
  const base: any = clone(demoState);
  delete base.id;

  return {
    ...base,
    name: '',
    eventDate: todayString(),
    ownerName: '',
    promptPayNumber: '',
    status: 'draft',
    people: [],
    items: [],
    attachedImage: '',
    settings: {
      ...base.settings,
      overallDiscount: 0,
      sharedPool: 0,
    },
  } as BillState;
}

function normalizeImportedBill(raw: any): BillState {
  const rawState = raw.state ? raw.state : raw;
  const base: any = clone(demoState);

  const normalized: any = {
    ...base,
    ...rawState,
    ownerName: rawState?.ownerName || '',
    promptPayNumber: rawState?.promptPayNumber || '',
    status: billStatuses.includes(rawState?.status) ? rawState.status : 'draft',
    attachedImage: rawState?.attachedImage || '',
    settings: {
      ...base.settings,
      ...(rawState?.settings || {}),
    },
    people: Array.isArray(rawState?.people)
      ? rawState.people.map((p: any) => ({
          id: p?.id || uid(),
          name: p?.name || '',
          active: typeof p?.active === 'boolean' ? p.active : true,
          drinkTier: drinkTiers.includes(p?.drinkTier) ? p.drinkTier : 'mid',
          note: p?.note || '',
          // รองรับการนำเข้าข้อมูลสถานะการจ่ายเงิน
          isPaid: typeof p?.isPaid === 'boolean' ? p.isPaid : false,
        }))
      : [],
    items: Array.isArray(rawState?.items)
      ? rawState.items.map((it: any) => ({
          id: it?.id || uid(),
          name: it?.name || '',
          category: categories.includes(it?.category) ? it.category : 'food',
          qty: Number(it?.qty || 0),
          unitPrice: Number(it?.unitPrice || 0),
          discountPercent: Number(it?.discountPercent || 0),
          splitMode: splitModes.includes(it?.splitMode) ? it.splitMode : 'all',
          participantIds: Array.isArray(it?.participantIds) ? it.participantIds : [],
          ownerId: it?.ownerId || '',
        }))
      : [],
  };

  return normalized as BillState;
}

function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function dataUrlToImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = dataUrl;
  });
}

async function safeLoadImage(url: string): Promise<HTMLImageElement | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.readAsDataURL(blob);
    });
    return await dataUrlToImage(dataUrl);
  } catch (e) {
    console.error('Failed to load image securely', e);
    return null;
  }
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
) {
  const words = text.split(' ');
  let line = '';
  let currentY = y;

  for (let i = 0; i < words.length; i += 1) {
    const testLine = line + words[i] + ' ';
    const width = ctx.measureText(testLine).width;

    if (width > maxWidth && i > 0) {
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

export default function BillEditor({
  initialState,
  mode = 'create',
  isReadOnly = false,
}: {
  initialState?: BillState;
  mode?: 'create' | 'edit';
  isReadOnly?: boolean;
}) {
  const [state, setState] = useState<BillState>(clone(initialState || demoState));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [exportingImage, setExportingImage] = useState(false);

  const importJsonRef = useRef<HTMLInputElement | null>(null);
  const attachImageRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialState) {
      setState(clone(initialState));
    }
  }, [initialState]);

  const result = useMemo(() => calculateBill(state), [state]);

  // อนุญาตให้รับ any ป้องกัน Typescript ฟ้องตอนเพิ่ม isPaid
  const updatePerson = (id: string, patch: Partial<Person> | Record<string, any>) => {
    setState((prev) => ({
      ...prev,
      people: prev.people.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  };

  const updateItem = (id: string, patch: Partial<Item>) => {
    setState((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    }));
  };

  const validateBeforeSave = (): string | null => {
    if (!state.name || state.name.trim() === '') {
      return '❌ กรุณาระบุ "ชื่อบิล" ก่อนทำการบันทึกครับ';
    }
    if (!state.people || state.people.length === 0) {
      return '❌ กรุณาเพิ่ม "รายการคน" อย่างน้อย 1 คนครับ';
    }
    if (state.people.some(p => !p.name || p.name.trim() === '')) {
      return '❌ มีรายการคนบางรายการที่ยังไม่ได้ใส่ "ชื่อ" กรุณาระบุชื่อคนให้ครบครับ';
    }
    if (!state.items || state.items.length === 0) {
      return '❌ กรุณาเพิ่ม "รายการบิล" (อาหาร/เครื่องดื่ม) อย่างน้อย 1 รายการครับ';
    }
    if (state.items.some(it => !it.name || it.name.trim() === '')) {
      return '❌ มีรายการบิลบางรายการที่ยังไม่ได้ใส่ "ชื่อ" กรุณาระบุชื่อรายการให้ครบครับ';
    }
    return null;
  };

  const onSave = async () => {
    const validationError = validateBeforeSave();
    if (validationError) {
      alert(validationError); 
      setMessage(validationError);
      return;
    }

    setSaving(true);
    setMessage('');

    try {
      const billId = await saveBill(state);
      
      if (!billId || billId === 'undefined' || billId === 'null') {
        throw new Error("ไม่ได้รับ Bill ID จากฐานข้อมูล");
      }

      setState((prev) => ({ ...prev, id: String(billId) } as BillState));
      setMessage(`บันทึกสำเร็จ ✅ Bill ID: ${billId}`);
      alert(`บันทึกข้อมูลเรียบร้อยแล้ว ✅\n(Bill ID: ${billId})`);

    } catch (e: any) {
      console.error('SAVE ERROR DETAILS:', e);
      let errorMessage = 'unknown error';
      if (e instanceof Error) {
        errorMessage = e.message;
      } else if (typeof e === 'string') {
        errorMessage = e;
      } else if (e && typeof e === 'object') {
        errorMessage = e.message || e.error_description || e.details || JSON.stringify(e);
      }
      
      const fullErrorMsg = `เกิดข้อผิดพลาดในการบันทึก: ${errorMessage}`;
      alert(`❌ ไม่สามารถบันทึกได้!\n\n${errorMessage}\n\n(โปรดเช็คการเชื่อมต่อ Database หรือโครงสร้างข้อมูล)`);
      setMessage(fullErrorMsg);
    } finally {
      setSaving(false);
    }
  };

  const onClearAll = () => {
    const confirmed = window.confirm(
      'ต้องการล้างข้อมูลทั้งหมดในหน้านี้ใช่หรือไม่?\nข้อมูลที่ยังไม่ได้บันทึกจะหายไป',
    );
    if (!confirmed) return;
    setState(newBlankBill());
    setMessage('ล้างข้อมูลทั้งหมดแล้ว');
  };

  const onRollForward = () => {
    const next: any = clone(state);
    delete next.id;
    next.eventDate = todayString();
    next.status = 'draft';
    next.name = state.name ? `${state.name} - ต่อรอบ ${todayString()}` : `บิลใหม่ ${todayString()}`;
    // เคลียร์สถานะการจ่ายเงินเวลาขึ้นบิลรอบใหม่
    next.people = next.people.map((p: any) => ({ ...p, isPaid: false }));
    setState(next as BillState);
    setMessage('สร้างร่างบิลใหม่จากข้อมูลเดิมแล้ว (Roll Forward)');
  };

  const onImportJsonClick = () => { importJsonRef.current?.click(); };
  const onAttachImageClick = () => { attachImageRef.current?.click(); };

  const onImportJson = async (file?: File) => {
    if (!file) return;
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      const importedState = normalizeImportedBill(raw);

      if (state.id) {
        importedState.id = state.id;
      } else {
        delete importedState.id;
      }

      setState(importedState);
      setMessage(`นำเข้า JSON สำเร็จ: ${file.name}`);
    } catch (e: any) {
      setMessage(`นำเข้า JSON ไม่สำเร็จ: ${e?.message || 'invalid file'}`);
    }
    if (importJsonRef.current) {
        importJsonRef.current.value = '';
    }
  };

  const onAttachImage = async (file?: File) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setState((prev) => ({ ...prev, attachedImage: String(reader.result || '') }));
      setMessage(`แนบรูปเรียบร้อย: ${file.name}`);
    };
    reader.onerror = () => { setMessage('ไม่สามารถอ่านไฟล์รูปได้'); };
    reader.readAsDataURL(file);
  };

  const onExportJson = () => {
    const data = { exportedAt: new Date().toISOString(), state, result };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' });
    downloadBlob(blob, `${(state.name || 'bill').replace(/[^\wก-๙-]+/g, '_')}_export.json`);
    setMessage('ส่งออก JSON เรียบร้อยแล้ว');
  };

  const onExportSummaryImage = async () => {
    try {
      setExportingImage(true);
      const width = 1400;
      const padding = 44;
      const rowHeight = 42;
      const headerHeight = 220;
      const summaryHeight = 180;
      const rowsHeight = Math.max(result.rows.length, 1) * rowHeight + 120;
      
      const ppHeight = state.promptPayNumber ? 280 : 0;
      const imgHeight = state.attachedImage ? 280 : 0;
      const height = headerHeight + summaryHeight + rowsHeight + ppHeight + imgHeight + 80;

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

      ctx.fillStyle = '#2563eb';
      ctx.beginPath();
      ctx.roundRect(24, 24, width - 48, 170, 28);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText('สรุปผลบิล', padding + 10, 82);

      ctx.font = '800 44px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText(state.name || 'ไม่ระบุชื่อบิล', padding + 10, 140);

      ctx.font = '400 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
      const statusText = statusLabels[state.status || 'draft'];
      const ownerText = state.ownerName ? state.ownerName : 'ไม่ระบุ';
      ctx.fillText(`วันที่: ${state.eventDate || '-'}  •  เจ้าของบิล: ${ownerText}  •  สถานะ: ${statusText}`, padding + 10, 180);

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
        ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText(s.label, x + 18, boxY + 36);

        ctx.fillStyle = '#0f172a';
        ctx.font = '800 30px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText(s.value, x + 18, boxY + 84);
      });

      const tableStartY = 390;
      ctx.fillStyle = '#111827';
      ctx.font = '800 28px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText('ผลลัพธ์รายบุคคล', padding, tableStartY);

      const tableY = tableStartY + 34;
      ctx.fillStyle = '#eff6ff';
      ctx.beginPath();
      ctx.roundRect(padding, tableY, width - padding * 2, 46, 16);
      ctx.fill();

      ctx.fillStyle = '#1e3a8a';
      ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText('ชื่อ', padding + 18, tableY + 30);
      ctx.fillText('รายละเอียด', padding + 260, tableY + 30);
      ctx.fillText('ยอดรวม', width - padding - 160, tableY + 30);

      let currentY = tableY + 74;

      result.rows.forEach((row, index) => {
        const y = currentY + index * rowHeight;
        if (index % 2 === 0) {
          ctx.fillStyle = '#fafcff';
          ctx.fillRect(padding, y - 24, width - padding * 2, rowHeight);
        }

        ctx.fillStyle = '#111827';
        ctx.font = '700 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
        
        // เช็คว่าจ่ายหรือยังจาก state.people
        const pInfo = state.people.find(p => p.id === row.personId) as any;
        const nameText = row.name + (pInfo?.isPaid ? ' (✔)' : '');
        ctx.fillText(nameText, padding + 18, y);

        ctx.fillStyle = '#6b7280';
        ctx.font = '400 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
        const detailText = `กองกลาง ${fmt(row.shared)} • Tier ${fmt(row.weighted)} • ส่วนตัว ${fmt(row.personal)}`;
        wrapText(ctx, detailText, padding + 260, y, width - 580, 20);

        ctx.fillStyle = '#111827';
        ctx.font = '800 18px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText(fmt(row.total), width - padding - 160, y);
      });

      let footerY = tableY + 74 + result.rows.length * rowHeight + 40;
      ctx.fillStyle = '#111827';
      ctx.font = '800 24px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText('ข้อมูลเพิ่มเติม', padding, footerY);
      footerY += 20;

      if (state.promptPayNumber) {
        ctx.fillStyle = '#64748b';
        ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText(`พร้อมเพย์ส่วนกลาง: ${state.promptPayNumber} (ระบุยอดเงินเอง)`, padding, footerY + 28);
        
        const genericQr = await safeLoadImage(`https://promptpay.io/${state.promptPayNumber}.png`);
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
        ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText('แนบรูปประกอบอ้างอิง', padding, footerY + 28);

        const qr = await dataUrlToImage(state.attachedImage);
        const imgSize = 180;
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.roundRect(padding, footerY + 50, imgSize + 24, imgSize + 24, 18);
        ctx.fill();
        ctx.drawImage(qr, padding + 12, footerY + 62, imgSize, imgSize);
        footerY += 250;
      }

      ctx.fillStyle = '#94a3b8';
      ctx.font = '400 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText(`ส่งออกเมื่อ ${new Date().toLocaleString('th-TH')}`, padding, height - 40);

      const dataUrl = canvas.toDataURL('image/png');
      downloadBlob(dataUrlToBlob(dataUrl), `${(state.name || 'bill').replace(/[^\wก-๙-]+/g, '_')}_summary.png`);
      setMessage('ส่งออกบิลสรุปสำเร็จ');
    } catch (e: any) {
      console.error(e);
      setMessage(`ส่งออกล้มเหลว: ${e?.message || 'unknown error'}`);
    } finally {
      setExportingImage(false);
    }
  };

  const onExportDetailedImage = async () => {
    try {
      setExportingImage(true);
      const width = 1400;
      const padding = 44;
      const headerHeight = 360;

      const rowRenderData = await Promise.all(
        result.rows.map(async (row) => {
          let qrImg: HTMLImageElement | null = null;
          if (state.promptPayNumber && row.total > 0) {
            qrImg = await safeLoadImage(`https://promptpay.io/${state.promptPayNumber}/${row.total}.png`);
          }
          const textHeight = 60 + (row.details.length * 32) + 40;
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

      ctx.fillStyle = '#2563eb';
      ctx.beginPath();
      ctx.roundRect(24, 24, width - 48, 170, 28);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.font = '700 24px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText('บิลแจกแจงรายละเอียดและสแกนจ่าย', padding + 10, 82);

      ctx.font = '800 44px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText(state.name || 'ไม่ระบุชื่อบิล', padding + 10, 140);

      ctx.font = '400 22px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
      const statusText = statusLabels[state.status || 'draft'];
      const ownerText = state.ownerName ? state.ownerName : 'ไม่ระบุ';
      ctx.fillText(`วันที่: ${state.eventDate || '-'}  •  เจ้าของบิล: ${ownerText}  •  สถานะ: ${statusText}`, padding + 10, 180);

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
        ctx.font = '500 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText(s.label, x + 18, boxY + 36);

        ctx.fillStyle = '#0f172a';
        ctx.font = '800 30px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText(s.value, x + 18, boxY + 84);
      });

      const tableStartY = 390;
      ctx.fillStyle = '#111827';
      ctx.font = '800 28px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText('รายละเอียดและ QR จ่ายเงินรายบุคคล', padding, tableStartY);

      let currentY = tableStartY + 30;
      const maxTextWidth = width - padding * 2 - 300;

      rowRenderData.forEach(({ row, qrImg, height }) => {
        ctx.fillStyle = '#fafcff';
        ctx.beginPath();
        ctx.roundRect(padding, currentY, width - padding * 2, height, 16);
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#1e3a8a';
        ctx.textAlign = 'left';
        ctx.font = '800 24px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
        
        // เช็คสถานะจ่ายเงินเพื่อแสดงในชื่อ
        const pInfo = state.people.find(p => p.id === row.personId) as any;
        const nameText = row.name + (pInfo?.isPaid ? ' (✔ จ่ายแล้ว)' : '');
        ctx.fillText(nameText, padding + 30, currentY + 44);

        ctx.fillStyle = '#475569';
        ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
        let detailY = currentY + 82;
        row.details.forEach((detail) => {
          ctx.fillText(`• ${detail}`, padding + 30, detailY, maxTextWidth);
          detailY += 32;
        });

        const rightX = width - padding - 30;
        ctx.textAlign = 'right';
        ctx.fillStyle = '#0f172a';
        ctx.font = '800 32px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
        ctx.fillText(`${fmt(row.total)} บาท`, rightX, currentY + 48);

        if (qrImg) {
          const qrSize = 130;
          ctx.drawImage(qrImg, rightX - qrSize, currentY + 65, qrSize, qrSize);
          ctx.fillStyle = '#64748b';
          ctx.font = '500 14px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('สแกนจ่าย', rightX - (qrSize / 2), currentY + 65 + qrSize + 22);
        } else {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '400 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
          if (row.total > 0 && !state.promptPayNumber) {
            ctx.fillText('ไม่มีพร้อมเพย์', rightX, currentY + 120);
          } else if (row.total === 0) {
            ctx.fillText('ไม่ต้องชำระ', rightX, currentY + 120);
          }
        }

        currentY += height + 24;
      });

      let footerY = currentY + 20;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#111827';
      ctx.font = '800 24px -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText('ข้อมูลเพิ่มเติม', padding, footerY);

      footerY += 30;
      ctx.fillStyle = '#64748b';
      ctx.font = '400 18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';

      if (state.attachedImage) {
        ctx.fillText('แนบรูปประกอบเรียบร้อย (สลิปหรือบิลอ้างอิง)', padding, footerY);
        const attachImg = await dataUrlToImage(state.attachedImage);
        const imgW = 200;
        const imgH = 200;
        ctx.fillStyle = '#f8fafc';
        ctx.beginPath();
        ctx.roundRect(padding, footerY + 20, imgW + 24, imgH + 24, 18);
        ctx.fill();
        ctx.drawImage(attachImg, padding + 12, footerY + 32, imgW, imgH);
      } else {
        const ppText = state.promptPayNumber 
          ? `หมายเลขพร้อมเพย์ส่วนกลาง: ${state.promptPayNumber}` 
          : 'ไม่มีการแนบรูปภาพหรือหมายเลขพร้อมเพย์';
        ctx.fillText(ppText, padding, footerY);
      }

      ctx.fillStyle = '#94a3b8';
      ctx.font = '400 16px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Arial, sans-serif';
      ctx.fillText(`สร้างข้อมูลเมื่อ ${new Date().toLocaleString('th-TH')}`, padding, height - 40);

      const dataUrl = canvas.toDataURL('image/png');
      downloadBlob(dataUrlToBlob(dataUrl), `${(state.name || 'bill').replace(/[^\wก-๙-]+/g, '_')}_detailed.png`);
      setMessage('ส่งออกบิลแบบละเอียดพร้อม QR สำเร็จ');
    } catch (e: any) {
      console.error(e);
      setMessage(`ส่งออกล้มเหลว: ${e?.message || 'unknown error'}`);
    } finally {
      setExportingImage(false);
    }
  };

  function dataUrlToBlob(dataUrl: string) {
    const parts = dataUrl.split(';base64,');
    const contentType = parts[0].split(':')[1];
    const raw = window.atob(parts[1]);
    const rawLength = raw.length;
    const uInt8Array = new Uint8Array(rawLength);
    for (let i = 0; i < rawLength; ++i) {
      uInt8Array[i] = raw.charCodeAt(i);
    }
    return new Blob([uInt8Array], { type: contentType });
  }

  return (
    <div className="page-shell">
      <div className="page-wrap">
        <div className="hero card">
          <div className="hero-content">
            <div className="eyebrow">Bill Pro Final</div>
            <h1>{isReadOnly ? 'รายละเอียดบิล' : (mode === 'create' ? 'ระบบจัดการบิล' : 'แก้ไขบิล')}</h1>
            <p>
              {isReadOnly 
                ? 'คุณกำลังอยู่ในโหมดเรียกดูข้อมูลเท่านั้น สามารถดูรายละเอียดและสแกน QR เพื่อจ่ายได้เลย' 
                : (mode === 'create'
                  ? 'กรอกข้อมูล คำนวณค่าใช้จ่าย และส่งออกผลลัพธ์เพื่อแชร์ได้ในหน้าเดียว'
                  : 'แก้ไขข้อมูลเดิม พร้อมสร้างบิลรอบใหม่หรือส่งออกผลลัพธ์ได้ทันที')}
            </p>
          </div>

          <div className="responsive-actions">
            {!isReadOnly && (
              <button className="btn secondary half-width" onClick={onClearAll} type="button">
                เคลียร์ทั้งหมด
              </button>
            )}
            {!isReadOnly && (
              <button className="btn secondary half-width" onClick={onRollForward} type="button">
                Roll Forward
              </button>
            )}
            <button className="btn secondary half-width" onClick={onExportSummaryImage} type="button" disabled={exportingImage}>
              {exportingImage ? '...' : 'รูป (สรุป)'}
            </button>
            <button className="btn secondary half-width" onClick={onExportDetailedImage} type="button" disabled={exportingImage}>
              {exportingImage ? '...' : 'รูป (ละเอียด+QR)'}
            </button>

            {!isReadOnly && state.id && (
              <div className="full-width share-btn-wrapper">
                <ShareButton billId={state.id} />
              </div>
            )}

            {!isReadOnly && (
              <button className="btn primary full-width" onClick={onSave} disabled={saving} type="button">
                {saving ? 'กำลังบันทึก...' : mode === 'create' ? 'บันทึกบิล' : 'อัปเดตบิล'}
              </button>
            )}
          </div>
        </div>

        {!isReadOnly && (
          <section className="card block tools-panel">
            <div className="section-title-row">
              <h3>เครื่องมือเพิ่มเติม</h3>
            </div>

            <div className="tools-grid">
              <button className="btn secondary" type="button" onClick={onImportJsonClick}>Import JSON</button>
              <button className="btn secondary" type="button" onClick={onExportJson}>Export JSON</button>
              <button className="btn secondary" type="button" onClick={onAttachImageClick}>แนบรูปประกอบอ้างอิง</button>
              <button
                className="btn secondary"
                type="button"
                onClick={() => { setState((prev) => ({ ...prev, attachedImage: '' })); setMessage('ลบรูปประกอบแล้ว'); }}
                disabled={!state.attachedImage}
              >
                ลบรูปแนบ
              </button>
            </div>

            <input ref={importJsonRef} type="file" accept=".json,application/json" style={{ display: 'none' }} onChange={(e) => onImportJson(e.target.files?.[0])} />
            <input ref={attachImageRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => onAttachImage(e.target.files?.[0])} />

            {state.attachedImage ? (
              <div className="attached-preview">
                <div className="attached-preview-text">
                  <strong>รูปประกอบที่แนบไว้</strong>
                  <span>ระบบจะนำรูปนี้ไปวางในส่วนท้ายของไฟล์รูปภาพที่ส่งออก</span>
                </div>
                <img src={state.attachedImage} alt="Attached share image" className="attached-preview-img" />
              </div>
            ) : null}
          </section>
        )}

        <div className="grid-top">
          <div className="card block">
            <h3>ข้อมูลบิล</h3>

            <div className="grid-form-2">
              <label>
                <span>ชื่อบิล</span>
                <input disabled={isReadOnly} value={state.name} onChange={(e) => setState({ ...state, name: e.target.value })} />
              </label>

              <label>
                <span>วันที่</span>
                <input disabled={isReadOnly} type="date" value={state.eventDate || ''} onChange={(e) => setState({ ...state, eventDate: e.target.value })} />
              </label>
              
              <label>
                <span>เจ้าของบิล (คนเก็บเงิน)</span>
                <input disabled={isReadOnly} value={state.ownerName || ''} onChange={(e) => setState({ ...state, ownerName: e.target.value })} placeholder="ตัวอย่าง: กอล์ฟ" />
              </label>

              <label>
                <span>สถานะบิล</span>
                <select disabled={isReadOnly} value={state.status || 'draft'} onChange={(e) => setState({ ...state, status: e.target.value as BillStatus })}>
                  {billStatuses.map((s) => ( <option key={s} value={s}>{statusLabels[s]}</option> ))}
                </select>
              </label>

              <label>
                <span>หมายเลขพร้อมเพย์ (PromptPay)</span>
                <input disabled={isReadOnly} value={state.promptPayNumber || ''} onChange={(e) => setState({ ...state, promptPayNumber: e.target.value })} placeholder="เบอร์โทรศัพท์ หรือ เลขบัตรประชาชน" />
              </label>
              
              <div></div>

              <label>
                <span>ภาษี (%)</span>
                <input disabled={isReadOnly} type="number" value={state.settings.taxPercent} onChange={(e) => setState({ ...state, settings: { ...state.settings, taxPercent: Number(e.target.value) } }) } />
              </label>

              <label>
                <span>Service Charge (%)</span>
                <input disabled={isReadOnly} type="number" value={state.settings.servicePercent} onChange={(e) => setState({ ...state, settings: { ...state.settings, servicePercent: Number(e.target.value) } }) } />
              </label>

              <label>
                <span>ส่วนลดรวม</span>
                <input disabled={isReadOnly} type="number" value={state.settings.overallDiscount} onChange={(e) => setState({ ...state, settings: { ...state.settings, overallDiscount: Number(e.target.value) } }) } />
              </label>

              <label>
                <span>กองกลางเพิ่มเติม</span>
                <input disabled={isReadOnly} type="number" value={state.settings.sharedPool} onChange={(e) => setState({ ...state, settings: { ...state.settings, sharedPool: Number(e.target.value) } }) } />
              </label>
            </div>

            {message ? <p className="message">{message}</p> : null}
          </div>

          <div className="card block">
            <h3>สรุปผล</h3>
            <div className="summary-list">
              <div><span>จำนวนคนที่ใช้งาน</span><strong>{result.summary.activePeople}</strong></div>
              <div><span>จำนวนรายการ</span><strong>{result.summary.itemCount}</strong></div>
              <div><span>ยอดรวมก่อนคำนวณ</span><strong>{fmt(result.summary.rawSubTotal)}</strong></div>
              <div><span>ยอดรวมสุทธิ</span><strong>{fmt(result.summary.grandTotal)}</strong></div>
            </div>
          </div>
        </div>

        <div className="grid-main">
          <section className="card block">
            <div className="section-title-row">
              <h3>รายการคน</h3>
              {!isReadOnly && <button className="btn small" onClick={() => setState((prev) => ({ ...prev, people: [...prev.people, emptyPerson()] }))} type="button">+ เพิ่มคน</button>}
            </div>

            <div className="table-wrap desktop-only">
              <table className="table">
                <thead>
                  <tr>
                    <th>ชื่อ</th>
                    <th>ระดับ</th>
                    <th>ใช้งาน</th>
                    <th>จ่ายแล้ว</th>
                    <th>หมายเหตุ</th>
                    {!isReadOnly && <th></th>}
                  </tr>
                </thead>
                <tbody>
                  {state.people.map((person) => (
                    <tr key={person.id}>
                      <td><input disabled={isReadOnly} value={person.name} onChange={(e) => updatePerson(person.id, { name: e.target.value })} /></td>
                      <td>
                        <select disabled={isReadOnly} value={person.drinkTier} onChange={(e) => updatePerson(person.id, { drinkTier: e.target.value as DrinkTier }) }>
                          {drinkTiers.map((tier) => ( <option key={tier} value={tier}>{drinkTierLabels[tier]}</option> ))}
                        </select>
                      </td>
                      <td>
                        <div className="check-center">
                          <input disabled={isReadOnly} type="checkbox" checked={person.active} onChange={(e) => updatePerson(person.id, { active: e.target.checked }) } />
                        </div>
                      </td>
                      <td>
                        <div className="check-center">
                          <input disabled={isReadOnly} type="checkbox" checked={(person as any).isPaid || false} onChange={(e) => updatePerson(person.id, { isPaid: e.target.checked }) } />
                        </div>
                      </td>
                      <td><input disabled={isReadOnly} value={person.note || ''} onChange={(e) => updatePerson(person.id, { note: e.target.value })} /></td>
                      {!isReadOnly && (
                        <td>
                          <button className="icon-btn" onClick={() => setState((prev) => ({ ...prev, people: prev.people.filter((p) => p.id !== person.id) })) } type="button">ลบ</button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mobile-only mobile-stack">
              {state.people.map((person, index) => (
                <details className="mobile-card mobile-collapse-card" key={person.id} open={index === 0}>
                  <summary className="mobile-card-summary">
                    <div>
                      <strong>{person.name || `คนที่ ${index + 1}`}</strong>
                      <span>{drinkTierLabels[person.drinkTier]}</span>
                    </div>
                    <span className="mobile-summary-toggle">เปิด / ปิด</span>
                  </summary>

                  <div className="mobile-card-head">
                    <h4>ข้อมูลผู้ร่วมรายการ</h4>
                    {!isReadOnly && <button className="icon-btn" onClick={() => setState((prev) => ({ ...prev, people: prev.people.filter((p) => p.id !== person.id) })) } type="button">ลบ</button>}
                  </div>

                  <div className="mobile-form-grid">
                    <label><span>ชื่อ</span><input disabled={isReadOnly} value={person.name} onChange={(e) => updatePerson(person.id, { name: e.target.value })} /></label>
                    <label>
                      <span>ระดับการดื่ม</span>
                      <select disabled={isReadOnly} value={person.drinkTier} onChange={(e) => updatePerson(person.id, { drinkTier: e.target.value as DrinkTier }) }>
                        {drinkTiers.map((tier) => ( <option key={tier} value={tier}>{drinkTierLabels[tier]}</option> ))}
                      </select>
                    </label>
                    <label><span>หมายเหตุ</span><input disabled={isReadOnly} value={person.note || ''} onChange={(e) => updatePerson(person.id, { note: e.target.value })} /></label>
                    
                    <label className="mobile-checkbox-row">
                      <span>ใช้งานอยู่</span>
                      <input disabled={isReadOnly} type="checkbox" checked={person.active} onChange={(e) => updatePerson(person.id, { active: e.target.checked }) } />
                    </label>
                    
                    <label className="mobile-checkbox-row" style={{ backgroundColor: (person as any).isPaid ? '#f0fdf4' : 'transparent', borderRadius: '8px', padding: '8px', border: '1px solid #e2e8f0' }}>
                      <span style={{ color: (person as any).isPaid ? '#16a34a' : 'inherit', fontWeight: (person as any).isPaid ? 'bold' : 'normal' }}>
                        {(person as any).isPaid ? '✔ จ่ายเงินแล้ว' : 'สถานะการจ่ายเงิน'}
                      </span>
                      <input disabled={isReadOnly} type="checkbox" checked={(person as any).isPaid || false} onChange={(e) => updatePerson(person.id, { isPaid: e.target.checked }) } style={{ width: '24px', height: '24px' }} />
                    </label>
                  </div>
                </details>
              ))}
            </div>
          </section>

          <section className="card block">
            <div className="section-title-row">
              <h3>ผลลัพธ์ต่อคน (แสดง QR จ่ายเงิน)</h3>
            </div>
            <div className="result-list">
              {result.rows.map((row) => {
                const pInfo = state.people.find(p => p.id === row.personId) as any;
                const isPaid = pInfo?.isPaid || false;

                return (
                  <div className="result-card" key={row.personId} style={{ display: 'flex', justifyContent: 'space-between', opacity: isPaid ? 0.6 : 1, borderLeft: isPaid ? '4px solid #16a34a' : 'none' }}>
                    <div className="result-card-main">
                      <h4>
                        {row.name} 
                        {isPaid && <span style={{ color: '#16a34a', fontSize: '14px', marginLeft: '8px' }}>✔ จ่ายแล้ว</span>}
                      </h4>
                      <p>กองกลาง {fmt(row.shared)} • ระดับ {fmt(row.weighted)} • ส่วนตัว {fmt(row.personal)}</p>
                      <details><summary>ดูรายละเอียด</summary><ul>{row.details.map((d, i) => ( <li key={i}>{d}</li> ))}</ul></details>
                    </div>
                    
                    <div style={{ textAlign: 'right', display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                      <div className="result-amount" style={{ marginBottom: '8px', color: isPaid ? '#16a34a' : 'inherit' }}>{fmt(row.total)}</div>
                      {state.promptPayNumber && row.total > 0 && !isPaid && (
                        <div style={{ padding: '6px', backgroundColor: 'white', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                          <img src={`https://promptpay.io/${state.promptPayNumber}/${row.total}.png`} alt={`QR สำหรับ ${row.name}`} style={{ width: '80px', height: '80px', display: 'block' }} />
                          <div style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', textAlign: 'center' }}>สแกนจ่าย</div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>

        <section className="card block">
          <div className="section-title-row">
            <h3>รายการบิล</h3>
            {!isReadOnly && <button className="btn small" onClick={() => setState((prev) => ({ ...prev, items: [...prev.items, emptyItem()] })) } type="button">+ เพิ่มรายการ</button>}
          </div>

          <div className="table-wrap desktop-only">
            <table className="table items-table">
              <thead>
                <tr>
                  <th>ชื่อ</th>
                  <th>หมวด</th>
                  <th>Qty</th>
                  <th>ราคา</th>
                  <th>Discount %</th>
                  <th>การคำนวณ</th>
                  <th>คนที่เกี่ยวข้อง</th>
                  <th>สุทธิ</th>
                  {!isReadOnly && <th></th>}
                </tr>
              </thead>
              <tbody>
                {state.items.map((item) => (
                  <tr key={item.id}>
                    <td><input disabled={isReadOnly} value={item.name} onChange={(e) => updateItem(item.id, { name: e.target.value })} /></td>
                    <td>
                      <select disabled={isReadOnly} value={item.category} onChange={(e) => updateItem(item.id, { category: e.target.value as Category }) }>
                        {categories.map((cat) => ( <option key={cat} value={cat}>{categoryLabels[cat]}</option> ))}
                      </select>
                    </td>
                    <td><input disabled={isReadOnly} type="number" value={item.qty} onChange={(e) => updateItem(item.id, { qty: Number(e.target.value) })} /></td>
                    <td><input disabled={isReadOnly} type="number" value={item.unitPrice} onChange={(e) => updateItem(item.id, { unitPrice: Number(e.target.value) }) } /></td>
                    <td><input disabled={isReadOnly} type="number" value={item.discountPercent} onChange={(e) => updateItem(item.id, { discountPercent: Number(e.target.value) }) } /></td>
                    <td>
                      <select disabled={isReadOnly} value={item.splitMode} onChange={(e) => updateItem(item.id, { splitMode: e.target.value as SplitMode }) }>
                        {splitModes.map((modeValue) => ( <option key={modeValue} value={modeValue}>{splitModeLabels[modeValue]}</option> ))}
                      </select>
                    </td>
                    <td>
                      {item.splitMode === 'owner' ? (
                        <select disabled={isReadOnly} value={item.ownerId || ''} onChange={(e) => updateItem(item.id, { ownerId: e.target.value })}>
                          <option value="">-- owner --</option>
                          {state.people.map((p) => ( <option key={p.id} value={p.id}>{p.name || 'ไม่มีชื่อ'}</option> ))}
                        </select>
                      ) : item.splitMode === 'selected' ? (
                        <div className="chips">
                          {state.people.map((p) => (
                            <button disabled={isReadOnly} type="button" key={p.id} className={`chip ${item.participantIds.includes(p.id) ? 'chip-on' : ''}`} onClick={() => updateItem(item.id, { participantIds: item.participantIds.includes(p.id) ? item.participantIds.filter((id) => id !== p.id) : [...item.participantIds, p.id], }) }>
                              {p.name || 'ไม่มีชื่อ'}
                            </button>
                          ))}
                        </div>
                      ) : item.splitMode === 'weighted-tier' ? ( <span className="muted">ใช้ระดับอัตโนมัติ</span> ) : ( <span className="muted">ไม่ต้องเลือก</span> )}
                    </td>
                    <td>{fmt(getNetItemTotal(item.qty, item.unitPrice, item.discountPercent))}</td>
                    {!isReadOnly && <td><button className="icon-btn" onClick={() => setState((prev) => ({ ...prev, items: prev.items.filter((x) => x.id !== item.id) })) } type="button">ลบ</button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mobile-only mobile-stack">
            {state.items.map((item, index) => (
              <details className="mobile-card mobile-collapse-card" key={item.id} open={index === 0}>
                <summary className="mobile-card-summary">
                  <div>
                    <strong>{item.name || `รายการที่ ${index + 1}`}</strong>
                    <span>{categoryLabels[item.category]}</span>
                  </div>
                  <span className="mobile-summary-toggle">เปิด / ปิด</span>
                </summary>

                <div className="mobile-card-head">
                  <h4>ข้อมูลรายการ</h4>
                  {!isReadOnly && <button className="icon-btn" onClick={() => setState((prev) => ({ ...prev, items: prev.items.filter((x) => x.id !== item.id) })) } type="button">ลบ</button>}
                </div>

                <div className="mobile-form-grid">
                  <label><span>ชื่อรายการ</span><input disabled={isReadOnly} value={item.name} onChange={(e) => updateItem(item.id, { name: e.target.value })} /></label>
                  <label>
                    <span>หมวด</span>
                    <select disabled={isReadOnly} value={item.category} onChange={(e) => updateItem(item.id, { category: e.target.value as Category }) }>
                      {categories.map((cat) => ( <option key={cat} value={cat}>{categoryLabels[cat]}</option> ))}
                    </select>
                  </label>

                  <div className="mobile-inline-2">
                    <label><span>จำนวน</span><input disabled={isReadOnly} type="number" value={item.qty} onChange={(e) => updateItem(item.id, { qty: Number(e.target.value) })} /></label>
                    <label><span>ราคา</span><input disabled={isReadOnly} type="number" value={item.unitPrice} onChange={(e) => updateItem(item.id, { unitPrice: Number(e.target.value) }) } /></label>
                  </div>

                  <div className="mobile-inline-2">
                    <label><span>ส่วนลด (%)</span><input disabled={isReadOnly} type="number" value={item.discountPercent} onChange={(e) => updateItem(item.id, { discountPercent: Number(e.target.value) }) } /></label>
                    <label><span>ยอดสุทธิ</span><input value={fmt(getNetItemTotal(item.qty, item.unitPrice, item.discountPercent))} readOnly /></label>
                  </div>

                  <label>
                    <span>รูปแบบการคำนวณ</span>
                    <select disabled={isReadOnly} value={item.splitMode} onChange={(e) => updateItem(item.id, { splitMode: e.target.value as SplitMode }) }>
                      {splitModes.map((modeValue) => ( <option key={modeValue} value={modeValue}>{splitModeLabels[modeValue]}</option> ))}
                    </select>
                  </label>

                  <div className="mobile-extra-block">
                    <span className="mobile-block-title">ผู้ที่เกี่ยวข้อง</span>
                    {item.splitMode === 'owner' ? (
                      <select disabled={isReadOnly} value={item.ownerId || ''} onChange={(e) => updateItem(item.id, { ownerId: e.target.value })}>
                        <option value="">-- owner --</option>
                        {state.people.map((p) => ( <option key={p.id} value={p.id}>{p.name || 'ไม่มีชื่อ'}</option> ))}
                      </select>
                    ) : item.splitMode === 'selected' ? (
                      <div className="chips">
                        {state.people.map((p) => (
                          <button disabled={isReadOnly} type="button" key={p.id} className={`chip ${item.participantIds.includes(p.id) ? 'chip-on' : ''}`} onClick={() => updateItem(item.id, { participantIds: item.participantIds.includes(p.id) ? item.participantIds.filter((id) => id !== p.id) : [...item.participantIds, p.id], }) }>
                            {p.name || 'ไม่มีชื่อ'}
                          </button>
                        ))}
                      </div>
                    ) : item.splitMode === 'weighted-tier' ? ( <span className="muted">ใช้ระดับการดื่มอัตโนมัติ</span> ) : ( <span className="muted">ไม่ต้องเลือกเพิ่มเติม</span> )}
                  </div>
                </div>
              </details>
            ))}
          </div>
        </section>

{/* =========================================
            Fixed Bottom Bar สำหรับมือถือโดยเฉพาะ
            ========================================= */}
        <div className="mobile-only">
          {/* Spacer ดันเนื้อหาด้านล่างสุดไม่ให้ถูกแถบ Fixed บัง */}
          <div style={{ height: '90px' }}></div>
          
          <div style={{ 
            position: 'fixed', 
            bottom: 0, 
            left: 0, 
            right: 0, 
            padding: '12px 16px', 
            background: 'rgba(255, 255, 255, 0.85)', 
            backdropFilter: 'blur(12px)',
            WebkitBackdropFilter: 'blur(12px)', // สำหรับ Safari
            borderTop: '1px solid #e2e8f0', 
            zIndex: 100,
            display: 'flex',
            alignItems: 'stretch',
            gap: '12px',
            boxShadow: '0 -4px 16px rgba(0, 0, 0, 0.05)',
            // รองรับขอบล่างของหน้าจอมือถือสมัยใหม่ (iPhone Home Indicator)
            paddingBottom: 'calc(12px + env(safe-area-inset-bottom))' 
          }}>
            
            {/* 1. ปุ่มแชร์/คัดลอกลิ้งก์ (แสดงเฉพาะตอนแก้ไขบิล) */}
            {!isReadOnly && state.id && (
              <div style={{ flex: '0 0 35%' }}>
                {/* บังคับให้ ShareButton ข้างในขยายเต็มพื้นที่ */}
                <div style={{ display: 'block', width: '100%', height: '100%' }}>
                  <ShareButton billId={state.id} />
                </div>
              </div>
            )}
            
            {/* 2. ปุ่มบันทึก/อัปเดต (ขยายเต็มพื้นที่ที่เหลือ) */}
            {!isReadOnly && (
              <button 
                className="btn primary" 
                type="button" 
                onClick={onSave} 
                disabled={saving} 
                style={{ 
                  flex: 1, 
                  margin: 0, 
                  height: '48px', // ความสูงปุ่มมาตรฐานบนมือถือ
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '16px',
                  fontWeight: '600'
                }}
              >
                {saving ? 'กำลังบันทึก...' : mode === 'create' ? 'บันทึกบิล' : 'อัปเดตบิล'}
              </button>
            )}
          </div>
        </div>
        {/* ========================================= */}
      </div>
    </div>
  );
}
