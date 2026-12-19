'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  ClipboardPaste,
  EyeOff,
  FileJson,
  Image as ImageIcon,
  Printer,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BILL_STATUSES,
  buildRollForwardBill,
  CATEGORIES,
  CATEGORY_LABELS,
  downloadBlob,
  DRINK_TIER_LABELS,
  DRINK_TIERS,
  emptyItem,
  emptyPerson,
  isBillCollectionOpen,
  newBlankBill,
  normalizeImportedBill,
  parseBillJsonText,
  resolveAutoBillStatus,
  safeFileName,
  SAMPLE_BILL_JSON,
  SPLIT_MODE_LABELS,
  SPLIT_MODES,
  STATUS_LABELS,
} from '@/lib/bill-helpers';
import { calculateBill, getNetItemTotal } from '@/lib/calc';
import { exportDetailedPng, exportSummaryPng } from '@/lib/export-canvas';
import { buildLocalQrProxyPath } from '@/lib/promptpay';
import { normalizeMemberName } from '@/lib/rbac';
import {
  deleteBill,
  getMemberDirectory,
  notifyBillMembers,
  reverifyPaymentSlipAuto,
  reviewPaymentSlip,
  saveBill,
  uploadPaymentSlip,
} from '@/lib/repo';
import {
  extractSlipQrFromImageFile,
  normalizeSlipImageForUpload,
} from '@/lib/slip-qr-client';
import {
  BillState,
  BillStatus,
  Category,
  DrinkTier,
  Item,
  MemberDirectoryItem,
  PaymentSlipRecord,
  Person,
  SplitMode,
} from '@/lib/types';
import { clone, fmt } from '@/lib/utils';
import MyBillHighlight from './MyBillHighlight';
import RollForwardModal from './RollForwardModal';
import ShareButton from './ShareButton';
import SlipViewerModal from './SlipViewerModal';

const EMPTY_SLIPS: PaymentSlipRecord[] = [];

interface BillEditorProps {
  initialState?: BillState;
  mode?: 'create' | 'edit';
  isReadOnly?: boolean;
  lockedOwnerName?: string;
  currentUserName?: string;
  canReviewSlips?: boolean;
  initialSlips?: PaymentSlipRecord[];
}

export default function BillEditor({
  initialState,
  mode = 'create',
  isReadOnly = false,
  lockedOwnerName,
  currentUserName,
  canReviewSlips = false,
  initialSlips,
}: BillEditorProps) {
  const router = useRouter();
  const [state, setState] = useState<BillState>(() => {
    if (initialState) return clone(initialState);
    return newBlankBill(lockedOwnerName || '');
  });
  const [slips, setSlips] = useState<PaymentSlipRecord[]>(() => initialSlips ?? EMPTY_SLIPS);
  const [activeSlip, setActiveSlip] = useState<PaymentSlipRecord | null>(null);
  const [directoryNames, setDirectoryNames] = useState<MemberDirectoryItem[]>([]);
  const [linkedPromptPayOwner, setLinkedPromptPayOwner] = useState('');

  const [saving, setSaving] = useState(false);
  const [notifying, setNotifying] = useState<'bill_sent' | 'follow_up' | null>(null);
  const [uploadingPersonId, setUploadingPersonId] = useState<string | null>(null);
  const [reviewingSlip, setReviewingSlip] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [deletingBill, setDeletingBill] = useState(false);
  const [pasteJsonOpen, setPasteJsonOpen] = useState(false);
  const [pasteJsonText, setPasteJsonText] = useState('');
  const [pasteJsonError, setPasteJsonError] = useState('');
  const [rollForwardOpen, setRollForwardOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [exportingImage, setExportingImage] = useState(false);

  const importJsonRef = useRef<HTMLInputElement | null>(null);
  const attachImageRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialState) {
      setState(clone(initialState));
    }
  }, [initialState]);

  useEffect(() => {
    if (initialSlips !== undefined) {
      setSlips(initialSlips);
    }
  }, [initialSlips]);

  useEffect(() => {
    if (isReadOnly) return;
    getMemberDirectory()
      .then((names) => setDirectoryNames(names))
      .catch(() => undefined);
  }, [isReadOnly]);

  const promptPayByNormalizedName = useMemo(() => {
    const map = new Map<string, { name: string; promptPayNumber: string }>();
    for (const item of directoryNames) {
      const norm = normalizeMemberName(item.name);
      if (norm && item.promptPayNumber) {
        map.set(norm, { name: item.name, promptPayNumber: item.promptPayNumber });
      }
    }
    return map;
  }, [directoryNames]);

  // Auto-link saved PromptPay for locked/default owner on create screen when promptPayNumber is still empty
  useEffect(() => {
    if (isReadOnly || mode !== 'create') return;
    const ownerCandidate = lockedOwnerName || state.ownerName || '';
    const norm = normalizeMemberName(ownerCandidate);
    if (!norm) return;
    const matched = promptPayByNormalizedName.get(norm);
    if (!matched) return;
    setState((prev) => {
      if (prev.promptPayNumber?.trim()) return prev;
      return { ...prev, promptPayNumber: matched.promptPayNumber };
    });
    setLinkedPromptPayOwner((prev) => prev || matched.name);
  }, [isReadOnly, mode, lockedOwnerName, state.ownerName, promptPayByNormalizedName]);

  const result = useMemo(() => calculateBill(state), [state]);
  const collectionOpen = isBillCollectionOpen(state);

  const currentUserMatch = useMemo(() => {
    if (!currentUserName) return null;
    const norm = normalizeMemberName(currentUserName);
    if (!norm) return null;
    const person = state.people.find((p) => normalizeMemberName(p.name) === norm);
    if (!person) return null;
    const row = result.rows.find((r) => r.personId === person.id);
    if (!row) return null;
    return { person, row };
  }, [currentUserName, state.people, result.rows]);

  const unpaidCount = useMemo(() => {
    const ownerNorm = normalizeMemberName(state.ownerName);
    return result.rows.filter((row) => {
      if (row.total <= 0) return false;
      const person = state.people.find((p) => p.id === row.personId);
      if (!person || !person.active || person.isPaid) return false;
      if (ownerNorm && normalizeMemberName(person.name) === ownerNorm) return false;
      return true;
    }).length;
  }, [result.rows, state.people, state.ownerName]);

  const slipsByPersonId = useMemo(() => {
    const map = new Map<string, PaymentSlipRecord[]>();
    for (const s of slips) {
      const list = map.get(s.personLegacyId) || [];
      list.push(s);
      map.set(s.personLegacyId, list);
    }
    return map;
  }, [slips]);

  const updatePerson = (id: string, patch: Partial<Person>) => {
    setState((prev) => {
      const next: BillState = {
        ...prev,
        people: prev.people.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      };
      next.status = resolveAutoBillStatus(next);
      return next;
    });
  };

  const handleOwnerNameChange = (nextOwnerName: string) => {
    const norm = normalizeMemberName(nextOwnerName);
    const matched = norm ? promptPayByNormalizedName.get(norm) : undefined;
    if (matched) {
      setLinkedPromptPayOwner(matched.name);
    } else {
      setLinkedPromptPayOwner('');
    }
    setState((prev) => ({
      ...prev,
      ownerName: nextOwnerName,
      ...(matched ? { promptPayNumber: matched.promptPayNumber } : {}),
    }));
  };

  const updateItem = (id: string, patch: Partial<Item>) => {
    setState((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    }));
  };

  const validateBeforeSave = (): string | null => {
    if (!state.name?.trim()) return 'กรุณาระบุชื่อบิลก่อนทำการบันทึก';
    if (!state.people?.length) return 'กรุณาเพิ่มรายชื่อคนอย่างน้อย 1 คน';
    if (state.people.some((p) => !p.name?.trim())) return 'กรุณาระบุชื่อคนให้ครบทุกรายการ';
    if (!state.items?.length) return 'กรุณาเพิ่มรายการบิลอย่างน้อย 1 รายการ';
    if (state.items.some((it) => !it.name?.trim())) return 'กรุณาระบุชื่อรายการให้ครบทุกรายการ';
    return null;
  };

  const persistCurrentBill = async (): Promise<BillState | null> => {
    const validationError = validateBeforeSave();
    if (validationError) {
      setErrorMsg(validationError);
      return null;
    }

    const payload: BillState = lockedOwnerName
      ? { ...state, ownerName: lockedOwnerName }
      : state;
    const saved = await saveBill(payload);
    const merged: BillState = { ...state, ...saved.bill, id: saved.id };
    setState(merged);
    router.refresh();
    return merged;
  };

  const onDeleteCurrentBill = async () => {
    if (!state.id) return;
    setErrorMsg('');
    setMessage('');
    setDeletingBill(true);
    try {
      await deleteBill(state.id);
      setConfirmDeleteOpen(false);
      router.push('/history');
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถลบบิลนี้ได้');
      setConfirmDeleteOpen(false);
    } finally {
      setDeletingBill(false);
    }
  };

  const onSave = async () => {
    setErrorMsg('');
    setMessage('');
    setSaving(true);
    try {
      const merged = await persistCurrentBill();
      if (merged?.id) {
        setMessage(`บันทึกข้อมูลสำเร็จ (Bill ID: ${merged.id})`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลได้');
    } finally {
      setSaving(false);
    }
  };

  const onSaveAndSend = async () => {
    if (!collectionOpen) {
      setErrorMsg('บิลนี้ปิดรับยอดชั่วคราวอยู่ กรุณาเปิดรับยอดในหัวข้อ "ข้อมูลบิล" ก่อนส่งบิลหาสมาชิก');
      return;
    }
    setErrorMsg('');
    setMessage('');
    setNotifying('bill_sent');
    try {
      const merged = await persistCurrentBill();
      if (!merged?.id) return;
      const notifyRes = await notifyBillMembers(merged.id, 'bill_sent');
      setState((prev) => ({
        ...prev,
        status: notifyRes.billStatus || 'sent',
        sentAt: new Date().toISOString(),
      }));
      setMessage(
        `ส่งบิลแจ้งเตือนให้สมาชิก ${notifyRes.notifiedCount} คนแล้ว (${notifyRes.recipients.join(', ')}) • Push สำเร็จ ${notifyRes.pushSentCount} เครื่อง`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถส่งบิลหาสมาชิกได้');
    } finally {
      setNotifying(null);
    }
  };

  const onFollowUp = async () => {
    if (!state.id) {
      setErrorMsg('กรุณาบันทึกบิลก่อนกดส่ง Follow-up');
      return;
    }
    setErrorMsg('');
    setMessage('');
    setNotifying('follow_up');
    try {
      const notifyRes = await notifyBillMembers(state.id, 'follow_up');
      setMessage(
        `ส่ง Follow-up ทวงยอดค้างให้ ${notifyRes.notifiedCount} คนแล้ว (${notifyRes.recipients.join(', ')}) • Push สำเร็จ ${notifyRes.pushSentCount} เครื่อง`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถส่ง Follow-up ได้');
    } finally {
      setNotifying(null);
    }
  };

  const handleUploadSlip = async (personId: string, file: File) => {
    if (!state.id) {
      setErrorMsg('กรุณาบันทึกบิลก่อนอัปโหลดสลิป');
      return;
    }
    setErrorMsg('');
    setMessage('');
    setUploadingPersonId(personId);
    try {
      const normalizedFile = await normalizeSlipImageForUpload(file);
      const qrPayload = await extractSlipQrFromImageFile(normalizedFile);
      const res = await uploadPaymentSlip(state.id, personId, normalizedFile, {
        qrPayload: qrPayload || undefined,
      });
      setSlips((prev) => [res.slip, ...prev]);
      setState((prev) => ({ ...prev, ...res.bill, id: state.id }));
      const qr = res.slip.qrVerification;
      const statusSuffix =
        res.bill.status === 'paid' ? ' • ทุกคนจ่ายครบแล้ว อัปเดตบิลเป็น "เก็บเงินเรียบร้อยแล้ว"' : '';
      if (qr?.verified) {
        setMessage(
          `${qr.message || 'ตรวจสลิปอัตโนมัติผ่านแล้ว'} • ยืนยันยอดของ ${res.slip.personName} แล้ว${statusSuffix}`
        );
      } else if (qr?.amountMatched === false) {
        setErrorMsg(
          qr.message ||
            `อัปโหลดสลิปของ ${res.slip.personName} แล้ว แต่ยอดในสลิปไม่ตรงกับยอดบิล รอเจ้าของบิลตรวจสอบ`
        );
      } else {
        setMessage(
          `อัปโหลดสลิปของ ${res.slip.personName} สำเร็จ (${qr?.message || 'รอเจ้าของบิลตรวจสอบ'})${statusSuffix}`
        );
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'อัปโหลดสลิปไม่สำเร็จ');
    } finally {
      setUploadingPersonId(null);
    }
  };

  const handleReviewSlip = async (
    slip: PaymentSlipRecord,
    decision: 'verified' | 'rejected'
  ) => {
    if (!state.id) return;
    setReviewingSlip(true);
    setErrorMsg('');
    try {
      const res = await reviewPaymentSlip(state.id, slip.id, decision);
      setSlips((prev) => prev.map((s) => (s.id === res.slip.id ? res.slip : s)));
      setState((prev) => ({ ...prev, ...res.bill, id: state.id }));
      setActiveSlip(res.slip);
      const statusSuffix =
        res.bill.status === 'paid' ? ' • อัปเดตสถานะบิลเป็น "เก็บเงินเรียบร้อยแล้ว"' : '';
      setMessage(
        decision === 'verified'
          ? `ยืนยันรับเงินจาก ${slip.personName} เรียบร้อยแล้ว${statusSuffix}`
          : `ย้อนสถานะของ ${slip.personName} เป็นค้างจ่ายและส่งแจ้งเตือนแล้ว`
      );
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'อัปเดตสถานะสลิปไม่สำเร็จ');
    } finally {
      setReviewingSlip(false);
    }
  };

  const handleAutoVerifySlip = async (slip: PaymentSlipRecord) => {
    if (!state.id) return;
    setReviewingSlip(true);
    setErrorMsg('');
    try {
      const res = await reverifyPaymentSlipAuto(state.id, slip.id);
      setSlips((prev) => prev.map((s) => (s.id === res.slip.id ? res.slip : s)));
      setState((prev) => ({ ...prev, ...res.bill, id: state.id }));
      setActiveSlip(res.slip);
      const qr = res.slip.qrVerification;
      if (qr?.verified) {
        setMessage(qr.message || 'ตรวจสลิปอัตโนมัติผ่านเรียบร้อยแล้ว');
      } else {
        setErrorMsg(qr?.message || 'ยังไม่สามารถยืนยันสลิปอัตโนมัติได้ รอเจ้าของบิลตรวจสอบ');
      }
      router.refresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ตรวจสอบสลิปอัตโนมัติไม่สำเร็จ');
    } finally {
      setReviewingSlip(false);
    }
  };

  const handlePrintWithQr = async () => {
    setPrinting(true);
    try {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.print-sheet img'));
      await Promise.all(
        imgs.map((img) => {
          if (img.complete && img.naturalWidth > 0) return Promise.resolve();
          return new Promise<void>((resolve) => {
            const done = () => resolve();
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
            window.setTimeout(done, 2500);
          });
        })
      );
      window.print();
    } finally {
      setPrinting(false);
    }
  };

  const executeClearAll = () => {
    setState(newBlankBill(lockedOwnerName || ''));
    setSlips([]);
    setConfirmClearOpen(false);
    setMessage('ล้างข้อมูลทั้งหมดเป็นค่าว่างแล้ว');
    setErrorMsg('');
  };

  const onClearAll = () => {
    const hasAnyData =
      Boolean(state.name?.trim()) ||
      Boolean(state.promptPayNumber?.trim()) ||
      Boolean(state.attachedImage) ||
      state.people.length > 0 ||
      state.items.length > 0 ||
      (!lockedOwnerName && Boolean(state.ownerName?.trim()));
    if (!hasAnyData) {
      executeClearAll();
      return;
    }
    setConfirmClearOpen(true);
  };

  const onApplyPastedJson = () => {
    setPasteJsonError('');
    setErrorMsg('');
    try {
      const imported = parseBillJsonText(pasteJsonText, lockedOwnerName);
      if (state.id) imported.id = state.id;
      if (!imported.promptPayNumber && imported.ownerName) {
        const matched = promptPayByNormalizedName.get(normalizeMemberName(imported.ownerName));
        if (matched) {
          imported.promptPayNumber = matched.promptPayNumber;
          setLinkedPromptPayOwner(matched.name);
        }
      }
      setState(imported);
      setPasteJsonOpen(false);
      setPasteJsonText('');
      setMessage(
        `นำเข้าบิลจาก JSON สำเร็จ (วันที่ ${imported.eventDate} • ${imported.people.length} คน, ${imported.items.length} รายการ)`
      );
    } catch (err) {
      setPasteJsonError(
        err instanceof Error ? err.message : 'ไม่สามารถอ่าน JSON นี้ได้ กรุณาตรวจสอบรูปแบบ'
      );
    }
  };

  const onPasteClipboardIntoJson = async () => {
    setPasteJsonError('');
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setPasteJsonError('คลิปบอร์ดว่างอยู่');
        return;
      }
      setPasteJsonText(text);
    } catch {
      setPasteJsonError('เบราว์เซอร์ไม่อนุญาตให้อ่านคลิปบอร์ดอัตโนมัติ กรุณากดวางในช่องข้อความโดยตรง');
    }
  };

  const onRollForwardSelect = (source: BillState, sourceLabel: string) => {
    const next = buildRollForwardBill(source, lockedOwnerName);
    setState(next);
    setSlips(EMPTY_SLIPS);
    setRollForwardOpen(false);
    setMessage(
      `นำข้อมูลจากบิล "${sourceLabel || source.name || 'ต้นแบบ'}" มากรอกอัตโนมัติแล้ว (${next.people.length} คน, ${next.items.length} รายการ • รีเซ็ตสถานะจ่ายแล้ว)`
    );
    setErrorMsg('');
  };

  const onImportJson = async (file?: File) => {
    if (!file) return;
    setErrorMsg('');
    try {
      const raw = JSON.parse(await file.text()) as unknown;
      const imported = normalizeImportedBill(raw, lockedOwnerName);
      if (state.id) imported.id = state.id;
      if (!imported.promptPayNumber && imported.ownerName) {
        const matched = promptPayByNormalizedName.get(normalizeMemberName(imported.ownerName));
        if (matched) {
          imported.promptPayNumber = matched.promptPayNumber;
          setLinkedPromptPayOwner(matched.name);
        }
      }
      setState(imported);
      setMessage(`นำเข้า JSON สำเร็จ: ${file.name} (วันที่ ${imported.eventDate})`);
    } catch (err) {
      setErrorMsg(`นำเข้า JSON ไม่สำเร็จ: ${err instanceof Error ? err.message : 'ไฟล์ไม่ถูกต้อง'}`);
    }
    if (importJsonRef.current) importJsonRef.current.value = '';
  };

  const onAttachImage = (file?: File) => {
    if (!file) return;
    if (file.size > 1_800_000) {
      setErrorMsg('ไฟล์รูปต้องมีขนาดไม่เกิน 1.8 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setState((prev) => ({ ...prev, attachedImage: String(reader.result || '') }));
      setMessage(`แนบรูปเรียบร้อย: ${file.name}`);
      setErrorMsg('');
    };
    reader.onerror = () => setErrorMsg('ไม่สามารถอ่านไฟล์รูปได้');
    reader.readAsDataURL(file);
  };

  const onExportJson = () => {
    const data = { exportedAt: new Date().toISOString(), state, result };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    downloadBlob(blob, safeFileName(state.name, 'export.json'));
    setMessage('ส่งออก JSON เรียบร้อยแล้ว');
  };

  const handleExportSummary = async () => {
    setExportingImage(true);
    setErrorMsg('');
    try {
      await exportSummaryPng(state, result);
      setMessage('ส่งออกบิลสรุปสำเร็จ');
    } catch (err) {
      setErrorMsg(`ส่งออกล้มเหลว: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setExportingImage(false);
    }
  };

  const handleExportDetailed = async () => {
    setExportingImage(true);
    setErrorMsg('');
    try {
      await exportDetailedPng(state, result);
      setMessage('ส่งออกบิลแบบละเอียดพร้อม QR สำเร็จ');
    } catch (err) {
      setErrorMsg(`ส่งออกล้มเหลว: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setExportingImage(false);
    }
  };

  const printTotalQr =
    state.promptPayNumber && result.summary.grandTotal > 0
      ? buildLocalQrProxyPath(state.promptPayNumber, result.summary.grandTotal)
      : null;

  return (
    <div className="page-shell">
      <div className="page-wrap">
        {currentUserMatch && (
          <MyBillHighlight
            billId={state.id}
            billName={state.name || 'บิลค่าใช้จ่าย'}
            ownerName={state.ownerName}
            promptPayNumber={state.promptPayNumber}
            isCollectionOpen={collectionOpen}
            person={currentUserMatch.person}
            row={currentUserMatch.row}
            slips={slipsByPersonId.get(currentUserMatch.person.id) || []}
            uploading={uploadingPersonId === currentUserMatch.person.id}
            onUploadSlip={handleUploadSlip}
            onOpenSlip={(slip) => setActiveSlip(slip)}
          />
        )}

        {!collectionOpen && (
          <div className="collection-paused-banner no-print" role="status">
            <EyeOff size={18} />
            <span>
              <strong>ปิดรับยอดชั่วคราว (ยังไม่พร้อมเก็บ):</strong> บิลนี้ถูกซ่อนจากรายการค้างจ่าย (บิลรวมของฉัน &amp; รวมบิลเรียกเก็บ) และจะไม่ส่งแจ้งเตือนจนกว่าจะเปิดรับยอด
            </span>
          </div>
        )}

        <div className="hero card no-print" id="bill-details-section">
          <div className="hero-content">
            <div className="eyebrow">We Bill</div>
            <h1>
              {isReadOnly
                ? state.name || 'รายละเอียดบิล'
                : mode === 'create'
                  ? 'สร้างบิลใหม่'
                  : state.name || 'แก้ไขบิล'}
            </h1>
            <p>
              {isReadOnly
                ? 'ตรวจสอบรายละเอียด สแกน QR จ่ายเงิน และแนบสลิปเพื่อให้ระบบอัปเดตสถานะจ่ายแล้วอัตโนมัติ'
                : 'กรอกรายการ คำนวณยอด กดส่งบิลแจ้งเตือนสมาชิก หรือติดตามคนค้างจ่ายได้ในหน้าเดียว'}
            </p>
          </div>

          <div className="responsive-actions">
            {!isReadOnly && (
              <button
                className={`btn ${collectionOpen ? 'primary' : 'secondary'} full-width`}
                onClick={onSaveAndSend}
                disabled={saving || notifying !== null || !collectionOpen}
                type="button"
                title={!collectionOpen ? 'เปิดรับยอดก่อนจึงจะส่งบิลหาสมาชิกได้' : undefined}
              >
                <Send size={16} />
                <span>
                  {!collectionOpen
                    ? 'ปิดรับยอดอยู่ (เปิดรับยอดก่อนส่งบิล)'
                    : notifying === 'bill_sent'
                      ? 'กำลังบันทึกและส่งแจ้งเตือน...'
                      : 'บันทึกและส่งบิลหาสมาชิก'}
                </span>
              </button>
            )}

            {!isReadOnly && state.id && unpaidCount > 0 && collectionOpen && (
              <button
                className="btn accent full-width"
                onClick={onFollowUp}
                disabled={notifying !== null}
                type="button"
              >
                <BellRing size={16} />
                <span>
                  {notifying === 'follow_up'
                    ? 'กำลังส่ง Follow-up...'
                    : `ส่งตามคนค้างจ่าย (${unpaidCount} คน)`}
                </span>
              </button>
            )}

            {!isReadOnly && (
              <button
                className={`btn ${collectionOpen ? 'secondary' : 'primary'} half-width`}
                onClick={onSave}
                disabled={saving || notifying !== null}
                type="button"
              >
                {saving ? 'กำลังบันทึก...' : !state.id ? 'บันทึกร่าง' : 'บันทึกแก้ไข'}
              </button>
            )}

            <button
              className="btn secondary half-width"
              onClick={handlePrintWithQr}
              type="button"
              disabled={printing}
            >
              <Printer size={15} />
              <span>{printing ? 'เตรียม QR...' : 'พิมพ์บิล + QR'}</span>
            </button>

            <button
              className="btn secondary half-width"
              onClick={handleExportSummary}
              type="button"
              disabled={exportingImage}
            >
              {exportingImage ? '...' : 'รูป (สรุป)'}
            </button>

            <button
              className="btn secondary half-width"
              onClick={handleExportDetailed}
              type="button"
              disabled={exportingImage}
            >
              {exportingImage ? '...' : 'รูป (ละเอียด+QR)'}
            </button>

            {!isReadOnly && (
              <button
                className="btn secondary half-width"
                onClick={() => setRollForwardOpen(true)}
                type="button"
              >
                <RefreshCw size={15} />
                <span>Roll Forward</span>
              </button>
            )}

            {!isReadOnly && (
              <button
                className="btn secondary half-width"
                onClick={() => {
                  setPasteJsonError('');
                  setPasteJsonOpen(true);
                }}
                type="button"
              >
                <FileJson size={15} />
                <span>วาง JSON</span>
              </button>
            )}

            {!isReadOnly && (
              <button className="btn secondary half-width" onClick={onClearAll} type="button">
                เคลียร์ทั้งหมด
              </button>
            )}

            {!isReadOnly && state.id && (
              <button
                className="btn secondary danger-outline half-width"
                onClick={() => setConfirmDeleteOpen(true)}
                disabled={deletingBill}
                type="button"
              >
                <Trash2 size={15} />
                <span>{deletingBill ? 'กำลังลบ...' : 'ลบบิลนี้'}</span>
              </button>
            )}

            {!isReadOnly && state.id && (
              <div className="full-width share-btn-wrapper">
                <ShareButton billId={state.id} />
              </div>
            )}
          </div>
        </div>

        {(message || errorMsg) && (
          <div className="no-print">
            {message && <p className="message success">{message}</p>}
            {errorMsg && <p className="message error">{errorMsg}</p>}
          </div>
        )}

        <datalist id="webill-members-list">
          {directoryNames.map((item) => (
            <option key={item.name} value={item.name}>
              {item.pushEnabled ? `${item.name} (Push พร้อม)` : item.name}
            </option>
          ))}
        </datalist>

        {!isReadOnly && (
          <section className="card block tools-panel no-print">
            <div className="section-title-row">
              <h3>เครื่องมือเพิ่มเติม</h3>
            </div>

            <div className="tools-grid">
              <button
                className="btn secondary"
                type="button"
                onClick={() => {
                  setPasteJsonError('');
                  setPasteJsonOpen(true);
                }}
              >
                <FileJson size={15} />
                <span>วาง JSON Text</span>
              </button>
              <button className="btn secondary" type="button" onClick={() => importJsonRef.current?.click()}>
                Import ไฟล์ JSON
              </button>
              <button className="btn secondary" type="button" onClick={onExportJson}>
                Export JSON
              </button>
              <button className="btn secondary" type="button" onClick={() => attachImageRef.current?.click()}>
                แนบรูปใบเสร็จอ้างอิง
              </button>
              <button
                className="btn secondary"
                type="button"
                onClick={() => {
                  setState((prev) => ({ ...prev, attachedImage: '' }));
                  setMessage('ลบรูปประกอบแล้ว');
                }}
                disabled={!state.attachedImage}
              >
                ลบรูปแนบ
              </button>
            </div>

            <input
              ref={importJsonRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => onImportJson(e.target.files?.[0])}
            />
            <input
              ref={attachImageRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={(e) => onAttachImage(e.target.files?.[0])}
            />

            {state.attachedImage ? (
              <div className="attached-preview">
                <div className="attached-preview-text">
                  <strong>รูปใบเสร็จอ้างอิง</strong>
                  <span>ระบบจะนำรูปนี้ไปวางในส่วนท้ายของไฟล์รูปภาพที่ส่งออก</span>
                </div>
                <img src={state.attachedImage} alt="Attached share image" className="attached-preview-img" />
              </div>
            ) : null}
          </section>
        )}

        <div className="grid-top no-print">
          <div className="card block">
            <h3>ข้อมูลบิล</h3>

            <div className="grid-form-2">
              <label>
                <span>ชื่อบิล</span>
                <input
                  disabled={isReadOnly}
                  value={state.name}
                  onChange={(e) => setState({ ...state, name: e.target.value })}
                />
              </label>

              <label>
                <span>วันที่</span>
                <input
                  disabled={isReadOnly}
                  type="date"
                  value={state.eventDate || ''}
                  onChange={(e) => setState({ ...state, eventDate: e.target.value })}
                />
              </label>

              <label>
                <span>เจ้าของบิล (ผู้จ่าย)</span>
                <input
                  disabled={isReadOnly || Boolean(lockedOwnerName)}
                  list="webill-members-list"
                  value={lockedOwnerName || state.ownerName || ''}
                  onChange={(e) => handleOwnerNameChange(e.target.value)}
                  placeholder="เช่น ต้น, พลอย"
                />
              </label>

              <label>
                <span>สถานะบิล</span>
                <select
                  disabled={isReadOnly}
                  value={state.status || 'draft'}
                  onChange={(e) => setState({ ...state, status: e.target.value as BillStatus })}
                >
                  {BILL_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                <span>หมายเลขพร้อมเพย์ (PromptPay)</span>
                <input
                  disabled={isReadOnly}
                  value={state.promptPayNumber || ''}
                  onChange={(e) => {
                    setLinkedPromptPayOwner('');
                    setState({ ...state, promptPayNumber: e.target.value });
                  }}
                  placeholder="เบอร์โทร 10 หลัก หรือบัตรประชาชน 13 หลัก"
                />
                {linkedPromptPayOwner && state.promptPayNumber && (
                  <small className="promptpay-linked-hint">
                    เชื่อมพร้อมเพย์ของ &ldquo;{linkedPromptPayOwner}&rdquo; อัตโนมัติ
                  </small>
                )}
              </label>

              <div className="collection-toggle-field">
                <span className="collection-toggle-label">การแสดงในรายการค้างจ่าย</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={collectionOpen}
                  disabled={isReadOnly}
                  className={`collection-switch-card ${collectionOpen ? 'is-open' : 'is-closed'}`}
                  onClick={() => setState((prev) => ({ ...prev, isCollectionOpen: !isBillCollectionOpen(prev) }))}
                >
                  <div className="collection-switch-copy">
                    <strong>{collectionOpen ? 'เปิดรับยอด' : 'ปิดรับยอดชั่วคราว'}</strong>
                    <span>
                      {collectionOpen
                        ? 'แสดงในรายการค้างจ่ายและแจ้งเตือนได้'
                        : 'ซ่อนจากรายการค้างจ่าย (ยังคิดไม่เสร็จ)'}
                    </span>
                  </div>
                  <span className={`apple-switch-track ${collectionOpen ? 'on' : 'off'}`} aria-hidden="true">
                    <span className="apple-switch-thumb" />
                  </span>
                </button>
              </div>

              <label>
                <span>ภาษี (%)</span>
                <input
                  disabled={isReadOnly}
                  type="number"
                  value={state.settings.taxPercent}
                  onChange={(e) =>
                    setState({
                      ...state,
                      settings: { ...state.settings, taxPercent: Number(e.target.value) },
                    })
                  }
                />
              </label>

              <label>
                <span>Service Charge (%)</span>
                <input
                  disabled={isReadOnly}
                  type="number"
                  value={state.settings.servicePercent}
                  onChange={(e) =>
                    setState({
                      ...state,
                      settings: { ...state.settings, servicePercent: Number(e.target.value) },
                    })
                  }
                />
              </label>

              <label>
                <span>ส่วนลดรวม</span>
                <input
                  disabled={isReadOnly}
                  type="number"
                  value={state.settings.overallDiscount}
                  onChange={(e) =>
                    setState({
                      ...state,
                      settings: { ...state.settings, overallDiscount: Number(e.target.value) },
                    })
                  }
                />
              </label>

              <label>
                <span>กองกลางเพิ่มเติม</span>
                <input
                  disabled={isReadOnly}
                  type="number"
                  value={state.settings.sharedPool}
                  onChange={(e) =>
                    setState({
                      ...state,
                      settings: { ...state.settings, sharedPool: Number(e.target.value) },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <div className="card block">
            <h3>สรุปผล</h3>
            <div className="summary-list">
              <div>
                <span>จำนวนคนที่ใช้งาน</span>
                <strong>{result.summary.activePeople}</strong>
              </div>
              <div>
                <span>จำนวนรายการ</span>
                <strong>{result.summary.itemCount}</strong>
              </div>
              <div>
                <span>ยอดรวมก่อนคำนวณ</span>
                <strong>{fmt(result.summary.rawSubTotal)}</strong>
              </div>
              <div>
                <span>ยอดรวมสุทธิ</span>
                <strong className="summary-grand">{fmt(result.summary.grandTotal)}</strong>
              </div>
            </div>
          </div>
        </div>

        <div className="grid-main no-print">
          <section className="card block">
            <div className="section-title-row">
              <h3>ผลลัพธ์ต่อคน (QR &amp; หลักฐานการโอน)</h3>
            </div>
            <div className="result-list">
              {result.rows.map((row) => {
                const pInfo = state.people.find((p) => p.id === row.personId);
                const isPaid = Boolean(pInfo?.isPaid);
                const personSlips = slipsByPersonId.get(row.personId) || [];
                const qrSrc =
                  !isPaid && row.total > 0
                    ? buildLocalQrProxyPath(state.promptPayNumber, row.total)
                    : null;
                const isCurrentUser =
                  Boolean(currentUserName) &&
                  normalizeMemberName(row.name) === normalizeMemberName(currentUserName);
                const canUploadForRow = Boolean(state.id) && (!isReadOnly || isCurrentUser);

                return (
                  <div
                    className={`result-card ${isPaid ? 'result-card-paid' : ''} ${
                      isCurrentUser ? 'result-card-me' : ''
                    }`}
                    key={row.personId}
                  >
                    <div className="result-card-main">
                      <h4>
                        {row.name}
                        {isCurrentUser && <span className="me-pill">คุณ</span>}
                        {isPaid && <span className="paid-pill">จ่ายแล้ว</span>}
                      </h4>
                      <p>
                        กองกลาง {fmt(row.shared)} • ระดับ {fmt(row.weighted)} • ส่วนตัว{' '}
                        {fmt(row.personal)}
                      </p>

                      <div className="result-slip-actions">
                        {canUploadForRow && (
                          <label className="btn secondary btn-xs slip-upload-label">
                            <Upload size={13} />
                            <span>
                              {uploadingPersonId === row.personId ? 'กำลังอัปโหลด...' : 'แนบสลิป'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingPersonId === row.personId}
                              style={{ display: 'none' }}
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) handleUploadSlip(row.personId, file);
                                e.target.value = '';
                              }}
                            />
                          </label>
                        )}

                        {personSlips.length > 0 && (
                          <button
                            type="button"
                            className="btn secondary btn-xs"
                            onClick={() => setActiveSlip(personSlips[0])}
                          >
                            <ImageIcon size={13} />
                            <span>ดูสลิป ({personSlips.length})</span>
                          </button>
                        )}

                        {personSlips[0]?.qrVerification?.verified && (
                          <span className="qr-verified-mini-pill">
                            <ShieldCheck size={12} />
                            <span>
                              QR ตรวจแล้ว • {personSlips[0].qrVerification.transRef}
                            </span>
                          </span>
                        )}
                      </div>

                      <details>
                        <summary>ดูรายละเอียด</summary>
                        <ul>
                          {row.details.map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </details>
                    </div>

                    <div className="result-card-side">
                      <div className={`result-amount ${isPaid ? 'amount-paid' : ''}`}>
                        {fmt(row.total)}
                      </div>
                      {qrSrc && (
                        <div className="qr-mini-box">
                          <img src={qrSrc} alt={`QR สำหรับ ${row.name}`} width={86} height={86} />
                          <span>สแกนจ่าย</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="card block">
            <div className="section-title-row">
              <h3>รายการคน</h3>
              {!isReadOnly && (
                <button
                  className="btn small"
                  onClick={() =>
                    setState((prev) => ({ ...prev, people: [...prev.people, emptyPerson()] }))
                  }
                  type="button"
                >
                  + เพิ่มคน
                </button>
              )}
            </div>

            <div className="table-wrap desktop-only">
              <table className="table">
                <thead>
                  <tr>
                    <th>ชื่อเล่น</th>
                    <th>ระดับ</th>
                    <th>ใช้งาน</th>
                    <th>จ่ายแล้ว</th>
                    <th>หมายเหตุ</th>
                    {!isReadOnly && <th />}
                  </tr>
                </thead>
                <tbody>
                  {state.people.map((person) => (
                    <tr key={person.id}>
                      <td>
                        <input
                          disabled={isReadOnly}
                          list="webill-members-list"
                          value={person.name}
                          onChange={(e) => updatePerson(person.id, { name: e.target.value })}
                          placeholder="เลือกหรือพิมพ์ชื่อเล่น"
                        />
                      </td>
                      <td>
                        <select
                          disabled={isReadOnly}
                          value={person.drinkTier}
                          onChange={(e) =>
                            updatePerson(person.id, { drinkTier: e.target.value as DrinkTier })
                          }
                        >
                          {DRINK_TIERS.map((tier) => (
                            <option key={tier} value={tier}>
                              {DRINK_TIER_LABELS[tier]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <div className="check-center">
                          <input
                            disabled={isReadOnly}
                            type="checkbox"
                            checked={person.active}
                            onChange={(e) => updatePerson(person.id, { active: e.target.checked })}
                          />
                        </div>
                      </td>
                      <td>
                        <div className="check-center">
                          <input
                            disabled={isReadOnly}
                            type="checkbox"
                            checked={Boolean(person.isPaid)}
                            onChange={(e) => updatePerson(person.id, { isPaid: e.target.checked })}
                          />
                        </div>
                      </td>
                      <td>
                        <input
                          disabled={isReadOnly}
                          value={person.note || ''}
                          onChange={(e) => updatePerson(person.id, { note: e.target.value })}
                        />
                      </td>
                      {!isReadOnly && (
                        <td>
                          <button
                            className="icon-btn"
                            onClick={() =>
                              setState((prev) => ({
                                ...prev,
                                people: prev.people.filter((p) => p.id !== person.id),
                              }))
                            }
                            type="button"
                          >
                            ลบ
                          </button>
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
                      <span>
                        {DRINK_TIER_LABELS[person.drinkTier]}
                        {person.isPaid ? ' • จ่ายแล้ว' : ''}
                      </span>
                    </div>
                    <span className="mobile-summary-toggle">เปิด / ปิด</span>
                  </summary>

                  <div className="mobile-card-head">
                    <h4>ข้อมูลผู้ร่วมรายการ</h4>
                    {!isReadOnly && (
                      <button
                        className="icon-btn"
                        onClick={() =>
                          setState((prev) => ({
                            ...prev,
                            people: prev.people.filter((p) => p.id !== person.id),
                          }))
                        }
                        type="button"
                      >
                        ลบ
                      </button>
                    )}
                  </div>

                  <div className="mobile-form-grid">
                    <label>
                      <span>ชื่อเล่น</span>
                      <input
                        disabled={isReadOnly}
                        list="webill-members-list"
                        value={person.name}
                        onChange={(e) => updatePerson(person.id, { name: e.target.value })}
                      />
                    </label>
                    <label>
                      <span>ระดับการดื่ม</span>
                      <select
                        disabled={isReadOnly}
                        value={person.drinkTier}
                        onChange={(e) =>
                          updatePerson(person.id, { drinkTier: e.target.value as DrinkTier })
                        }
                      >
                        {DRINK_TIERS.map((tier) => (
                          <option key={tier} value={tier}>
                            {DRINK_TIER_LABELS[tier]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>หมายเหตุ</span>
                      <input
                        disabled={isReadOnly}
                        value={person.note || ''}
                        onChange={(e) => updatePerson(person.id, { note: e.target.value })}
                      />
                    </label>
                    <label className="mobile-checkbox-row">
                      <span>ใช้งานอยู่</span>
                      <input
                        disabled={isReadOnly}
                        type="checkbox"
                        checked={person.active}
                        onChange={(e) => updatePerson(person.id, { active: e.target.checked })}
                      />
                    </label>
                    <label className={`mobile-checkbox-row ${person.isPaid ? 'paid-highlight' : ''}`}>
                      <span>{person.isPaid ? 'จ่ายเงินแล้ว' : 'สถานะการจ่ายเงิน'}</span>
                      <input
                        disabled={isReadOnly}
                        type="checkbox"
                        checked={Boolean(person.isPaid)}
                        onChange={(e) => updatePerson(person.id, { isPaid: e.target.checked })}
                      />
                    </label>
                  </div>
                </details>
              ))}
            </div>
          </section>
        </div>

        {slips.length > 0 && (
          <section className="card block no-print">
            <div className="section-title-row">
              <h3>หลักฐานการโอนย้อนหลัง ({slips.length})</h3>
            </div>
            <div className="slip-history-grid">
              {slips.map((slip) => (
                <button
                  key={slip.id}
                  type="button"
                  className="slip-thumb-card"
                  onClick={() => setActiveSlip(slip)}
                >
                  <img src={slip.imageUrl} alt={`สลิป ${slip.personName}`} />
                  <div className="slip-thumb-meta">
                    <strong>{slip.personName}</strong>
                    <span>{fmt(slip.amount)}</span>
                    <span className={`slip-mini-status slip-${slip.status}`}>
                      {slip.status === 'verified'
                        ? 'ยืนยันแล้ว'
                        : slip.status === 'rejected'
                          ? 'ย้อนสถานะ'
                          : 'จ่ายแล้ว (แนบสลิป)'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="card block no-print">
          <div className="section-title-row">
            <h3>รายการบิล</h3>
            {!isReadOnly && (
              <button
                className="btn small"
                onClick={() =>
                  setState((prev) => ({ ...prev, items: [...prev.items, emptyItem()] }))
                }
                type="button"
              >
                + เพิ่มรายการ
              </button>
            )}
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
                  {!isReadOnly && <th />}
                </tr>
              </thead>
              <tbody>
                {state.items.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <input
                        disabled={isReadOnly}
                        value={item.name}
                        onChange={(e) => updateItem(item.id, { name: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        disabled={isReadOnly}
                        value={item.category}
                        onChange={(e) =>
                          updateItem(item.id, { category: e.target.value as Category })
                        }
                      >
                        {CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>
                            {CATEGORY_LABELS[cat]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        disabled={isReadOnly}
                        type="number"
                        value={item.qty}
                        onChange={(e) => updateItem(item.id, { qty: Number(e.target.value) })}
                      />
                    </td>
                    <td>
                      <input
                        disabled={isReadOnly}
                        type="number"
                        value={item.unitPrice}
                        onChange={(e) => updateItem(item.id, { unitPrice: Number(e.target.value) })}
                      />
                    </td>
                    <td>
                      <input
                        disabled={isReadOnly}
                        type="number"
                        value={item.discountPercent}
                        onChange={(e) =>
                          updateItem(item.id, { discountPercent: Number(e.target.value) })
                        }
                      />
                    </td>
                    <td>
                      <select
                        disabled={isReadOnly}
                        value={item.splitMode}
                        onChange={(e) =>
                          updateItem(item.id, { splitMode: e.target.value as SplitMode })
                        }
                      >
                        {SPLIT_MODES.map((modeValue) => (
                          <option key={modeValue} value={modeValue}>
                            {SPLIT_MODE_LABELS[modeValue]}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      {item.splitMode === 'owner' ? (
                        <select
                          disabled={isReadOnly}
                          value={item.ownerId || ''}
                          onChange={(e) => updateItem(item.id, { ownerId: e.target.value })}
                        >
                          <option value="">-- owner --</option>
                          {state.people.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name || 'ไม่มีชื่อ'}
                            </option>
                          ))}
                        </select>
                      ) : item.splitMode === 'selected' ? (
                        <div className="chips">
                          {state.people.map((p) => (
                            <button
                              disabled={isReadOnly}
                              type="button"
                              key={p.id}
                              className={`chip ${item.participantIds.includes(p.id) ? 'chip-on' : ''}`}
                              onClick={() =>
                                updateItem(item.id, {
                                  participantIds: item.participantIds.includes(p.id)
                                    ? item.participantIds.filter((id) => id !== p.id)
                                    : [...item.participantIds, p.id],
                                })
                              }
                            >
                              {p.name || 'ไม่มีชื่อ'}
                            </button>
                          ))}
                        </div>
                      ) : item.splitMode === 'weighted-tier' ? (
                        <span className="muted">ใช้ระดับอัตโนมัติ</span>
                      ) : (
                        <span className="muted">ไม่ต้องเลือก</span>
                      )}
                    </td>
                    <td>{fmt(getNetItemTotal(item.qty, item.unitPrice, item.discountPercent))}</td>
                    {!isReadOnly && (
                      <td>
                        <button
                          className="icon-btn"
                          onClick={() =>
                            setState((prev) => ({
                              ...prev,
                              items: prev.items.filter((x) => x.id !== item.id),
                            }))
                          }
                          type="button"
                        >
                          ลบ
                        </button>
                      </td>
                    )}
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
                    <span>
                      {CATEGORY_LABELS[item.category]} •{' '}
                      {fmt(getNetItemTotal(item.qty, item.unitPrice, item.discountPercent))}
                    </span>
                  </div>
                  <span className="mobile-summary-toggle">เปิด / ปิด</span>
                </summary>

                <div className="mobile-card-head">
                  <h4>ข้อมูลรายการ</h4>
                  {!isReadOnly && (
                    <button
                      className="icon-btn"
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          items: prev.items.filter((x) => x.id !== item.id),
                        }))
                      }
                      type="button"
                    >
                      ลบ
                    </button>
                  )}
                </div>

                <div className="mobile-form-grid">
                  <label>
                    <span>ชื่อรายการ</span>
                    <input
                      disabled={isReadOnly}
                      value={item.name}
                      onChange={(e) => updateItem(item.id, { name: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>หมวด</span>
                    <select
                      disabled={isReadOnly}
                      value={item.category}
                      onChange={(e) =>
                        updateItem(item.id, { category: e.target.value as Category })
                      }
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="mobile-inline-2">
                    <label>
                      <span>จำนวน</span>
                      <input
                        disabled={isReadOnly}
                        type="number"
                        value={item.qty}
                        onChange={(e) => updateItem(item.id, { qty: Number(e.target.value) })}
                      />
                    </label>
                    <label>
                      <span>ราคา</span>
                      <input
                        disabled={isReadOnly}
                        type="number"
                        value={item.unitPrice}
                        onChange={(e) => updateItem(item.id, { unitPrice: Number(e.target.value) })}
                      />
                    </label>
                  </div>

                  <div className="mobile-inline-2">
                    <label>
                      <span>ส่วนลด (%)</span>
                      <input
                        disabled={isReadOnly}
                        type="number"
                        value={item.discountPercent}
                        onChange={(e) =>
                          updateItem(item.id, { discountPercent: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label>
                      <span>ยอดสุทธิ</span>
                      <input
                        value={fmt(getNetItemTotal(item.qty, item.unitPrice, item.discountPercent))}
                        readOnly
                      />
                    </label>
                  </div>

                  <label>
                    <span>รูปแบบการคำนวณ</span>
                    <select
                      disabled={isReadOnly}
                      value={item.splitMode}
                      onChange={(e) =>
                        updateItem(item.id, { splitMode: e.target.value as SplitMode })
                      }
                    >
                      {SPLIT_MODES.map((modeValue) => (
                        <option key={modeValue} value={modeValue}>
                          {SPLIT_MODE_LABELS[modeValue]}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="mobile-extra-block">
                    <span className="mobile-block-title">ผู้ที่เกี่ยวข้อง</span>
                    {item.splitMode === 'owner' ? (
                      <select
                        disabled={isReadOnly}
                        value={item.ownerId || ''}
                        onChange={(e) => updateItem(item.id, { ownerId: e.target.value })}
                      >
                        <option value="">-- owner --</option>
                        {state.people.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name || 'ไม่มีชื่อ'}
                          </option>
                        ))}
                      </select>
                    ) : item.splitMode === 'selected' ? (
                      <div className="chips">
                        {state.people.map((p) => (
                          <button
                            disabled={isReadOnly}
                            type="button"
                            key={p.id}
                            className={`chip ${item.participantIds.includes(p.id) ? 'chip-on' : ''}`}
                            onClick={() =>
                              updateItem(item.id, {
                                participantIds: item.participantIds.includes(p.id)
                                  ? item.participantIds.filter((id) => id !== p.id)
                                  : [...item.participantIds, p.id],
                              })
                            }
                          >
                            {p.name || 'ไม่มีชื่อ'}
                          </button>
                        ))}
                      </div>
                    ) : item.splitMode === 'weighted-tier' ? (
                      <span className="muted">ใช้ระดับอัตโนมัติ</span>
                    ) : (
                      <span className="muted">ไม่ต้องเลือก</span>
                    )}
                  </div>
                </div>
              </details>
            ))}
          </div>
        </section>

        {/* Dedicated Print Layout including PromptPay QR Codes */}
        <section className="print-sheet" aria-label="ฉบับสำหรับพิมพ์พร้อม QR">
          <div className="print-head">
            <div>
              <div className="print-brand">We Bill</div>
              <h2>{state.name || 'บิลค่าใช้จ่าย'}</h2>
              <p>
                วันที่: {state.eventDate || '-'} • เจ้าของบิล: {state.ownerName || '-'} • พร้อมเพย์:{' '}
                {state.promptPayNumber || '-'}
              </p>
            </div>
            <div className="print-total-box">
              <span>ยอดรวมสุทธิ</span>
              <strong>{fmt(result.summary.grandTotal)}</strong>
            </div>
          </div>

          <table className="print-table">
            <thead>
              <tr>
                <th>รายการ</th>
                <th>หมวด</th>
                <th>จำนวน</th>
                <th>ราคา/หน่วย</th>
                <th>สุทธิ</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.name}</td>
                  <td>{CATEGORY_LABELS[item.category]}</td>
                  <td>{item.qty}</td>
                  <td>{fmt(item.unitPrice)}</td>
                  <td>{fmt(getNetItemTotal(item.qty, item.unitPrice, item.discountPercent))}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className="print-section-title">สรุปยอดและ PromptPay QR รายคน</h3>
          <div className="print-people-grid">
            {result.rows.map((row) => {
              const pInfo = state.people.find((p) => p.id === row.personId);
              const isPaid = Boolean(pInfo?.isPaid);
              const qrSrc =
                !isPaid && row.total > 0
                  ? buildLocalQrProxyPath(state.promptPayNumber, row.total)
                  : null;
              return (
                <div key={row.personId} className="print-person-card">
                  <div className="print-person-meta">
                    <strong>
                      {row.name} {isPaid ? '(จ่ายแล้ว)' : ''}
                    </strong>
                    <div className="print-person-amount">{fmt(row.total)}</div>
                    <div className="print-person-sub">
                      กองกลาง {fmt(row.shared)} • ระดับ {fmt(row.weighted)} • ส่วนตัว {fmt(row.personal)}
                    </div>
                  </div>
                  {qrSrc ? (
                    <img src={qrSrc} alt={`QR ${row.name}`} width={96} height={96} className="print-qr-img" />
                  ) : isPaid ? (
                    <div className="print-paid-badge">
                      <CheckCircle2 size={20} /> จ่ายแล้ว
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          {printTotalQr && (
            <div className="print-footer-qr">
              <div>
                <strong>QR รวมยอดทั้งบิล ({fmt(result.summary.grandTotal)})</strong>
                <p>พร้อมเพย์: {state.promptPayNumber}</p>
              </div>
              <img src={printTotalQr} alt="QR รวมทั้งบิล" width={112} height={112} className="print-qr-img" />
            </div>
          )}
        </section>

        <SlipViewerModal
          slip={activeSlip}
          canReview={canReviewSlips}
          canAutoVerify={Boolean(
            activeSlip &&
              currentUserName &&
              normalizeMemberName(activeSlip.personName) === normalizeMemberName(currentUserName)
          )}
          busy={reviewingSlip}
          onClose={() => setActiveSlip(null)}
          onReview={handleReviewSlip}
          onAutoVerify={handleAutoVerifySlip}
        />

        <RollForwardModal
          open={rollForwardOpen}
          currentBill={state}
          onClose={() => setRollForwardOpen(false)}
          onSelectBill={onRollForwardSelect}
        />

        {pasteJsonOpen && (
          <div
            className="modal-backdrop no-print"
            role="dialog"
            aria-modal="true"
            aria-labelledby="paste-json-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPasteJsonOpen(false);
            }}
          >
            <div className="card modal-card json-paste-modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <div>
                  <h3 id="paste-json-title">สร้างบิลจาก JSON Text</h3>
                  <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    วาง JSON ที่ Export จาก We Bill หรือ JSON แบบย่อ (รองรับโค้ดบล็อก ```json)
                  </p>
                </div>
                <button
                  type="button"
                  className="notif-close-btn"
                  onClick={() => setPasteJsonOpen(false)}
                  aria-label="ปิดหน้าต่าง"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="json-paste-toolbar">
                <button
                  type="button"
                  className="btn secondary btn-xs"
                  onClick={onPasteClipboardIntoJson}
                >
                  <ClipboardPaste size={13} />
                  <span>วางจากคลิปบอร์ด</span>
                </button>
                <button
                  type="button"
                  className="btn secondary btn-xs"
                  onClick={() => {
                    setPasteJsonError('');
                    setPasteJsonText(SAMPLE_BILL_JSON);
                  }}
                >
                  <span>ใส่ตัวอย่าง JSON</span>
                </button>
                <button
                  type="button"
                  className="btn secondary btn-xs"
                  onClick={() => {
                    setPasteJsonText('');
                    setPasteJsonError('');
                  }}
                  disabled={!pasteJsonText}
                >
                  <span>ล้างข้อความ</span>
                </button>
              </div>

              <textarea
                className="json-paste-textarea"
                rows={11}
                value={pasteJsonText}
                onChange={(e) => {
                  setPasteJsonText(e.target.value);
                  if (pasteJsonError) setPasteJsonError('');
                }}
                placeholder={'{\n  "name": "ชื่อบิล",\n  "people": ["ต้น", "พลอย"],\n  "items": [{ "name": "อาหาร", "qty": 1, "unitPrice": 500 }]\n}'}
                spellCheck={false}
              />

              {pasteJsonError && <p className="message error" style={{ marginTop: 10 }}>{pasteJsonError}</p>}

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => setPasteJsonOpen(false)}
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className="btn primary"
                  onClick={onApplyPastedJson}
                  disabled={!pasteJsonText.trim()}
                >
                  <FileJson size={15} />
                  <span>นำเข้าลงฟอร์มบิล</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {confirmClearOpen && (
          <div
            className="modal-backdrop no-print"
            role="dialog"
            aria-modal="true"
            aria-labelledby="editor-clear-bill-title"
            onClick={() => setConfirmClearOpen(false)}
          >
            <div className="card modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <h3 id="editor-clear-bill-title">เคลียร์ข้อมูลทั้งหมด</h3>
                <button
                  type="button"
                  className="notif-close-btn"
                  onClick={() => setConfirmClearOpen(false)}
                  aria-label="ปิดหน้าต่าง"
                >
                  <X size={16} />
                </button>
              </div>
              <p className="muted" style={{ marginTop: 10 }}>
                ต้องการล้างข้อมูลทั้งหมดในหน้านี้เป็นค่าว่างใช่หรือไม่? ข้อมูลที่ยังไม่บันทึกจะหายไป
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => setConfirmClearOpen(false)}
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className="btn danger"
                  onClick={executeClearAll}
                >
                  ยืนยันเคลียร์ทั้งหมด
                </button>
              </div>
            </div>
          </div>
        )}

        {confirmDeleteOpen && state.id && (
          <div
            className="modal-backdrop no-print"
            role="dialog"
            aria-modal="true"
            aria-labelledby="editor-delete-bill-title"
            onClick={() => {
              if (!deletingBill) setConfirmDeleteOpen(false);
            }}
          >
            <div className="card modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <h3 id="editor-delete-bill-title">ยืนยันการลบบิล</h3>
                <button
                  type="button"
                  className="icon-pill-btn"
                  disabled={deletingBill}
                  onClick={() => setConfirmDeleteOpen(false)}
                  aria-label="ปิดหน้าต่าง"
                >
                  <X size={16} />
                </button>
              </div>
              <p className="muted" style={{ marginTop: 10 }}>
                ต้องการลบบิล <strong>&ldquo;{state.name}&rdquo;</strong> ออกจากฐานข้อมูลอย่างถาวรใช่หรือไม่?
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn secondary"
                  disabled={deletingBill}
                  onClick={() => setConfirmDeleteOpen(false)}
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={deletingBill}
                  onClick={onDeleteCurrentBill}
                >
                  <Trash2 size={15} />
                  <span>{deletingBill ? 'กำลังลบบิล...' : 'ยืนยันลบบิลถาวร'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
