import React from 'react';

export function WeBillMark({ size = 36 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
      className="wb-logo-mark"
    >
      <defs>
        <linearGradient id="wbMarkBg" x1="12" y1="8" x2="116" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="48%" stopColor="#3b82f6" />
          <stop offset="100%" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id="wbMarkShine" x1="16" y1="12" x2="96" y2="86" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="wbMarkReceipt" x1="34" y1="26" x2="94" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
          <stop offset="100%" stopColor="#e0f2fe" stopOpacity="0.92" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="120" height="120" rx="30" fill="url(#wbMarkBg)" />
      <rect x="4" y="4" width="120" height="62" rx="30" fill="url(#wbMarkShine)" />
      <path
        d="M36 31C36 27.6863 38.6863 25 42 25H86C89.3137 25 92 27.6863 92 31V96.5C92 98.4 89.8 99.5 88.3 98.3L81.8 93.2C80.7 92.3 79.2 92.3 78.1 93.2L71.9 98.2C70.8 99.1 69.2 99.1 68.1 98.2L61.9 93.2C60.8 92.3 59.2 92.3 58.1 93.2L51.9 98.2C50.8 99.1 49.2 99.1 48.1 98.2L41.7 93.2C40.2 92 36 93.1 36 95V31Z"
        fill="url(#wbMarkReceipt)"
      />
      <path
        d="M47 46L52.8 66L59.4 51.5L66 66L71.8 46"
        stroke="#2563eb"
        strokeWidth="5.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="81" cy="46" r="5" fill="#7c3aed" />
      <rect x="47" y="75" width="34" height="5.5" rx="2.75" fill="#93c5fd" />
    </svg>
  );
}

export function WeBillBrand({ size = 34, showTagline = false }: { size?: number; showTagline?: boolean }) {
  return (
    <span className="wb-brand-lockup">
      <WeBillMark size={size} />
      <span className="wb-brand-text">
        <span className="wb-brand-name">We Bill</span>
        {showTagline && <span className="wb-brand-tag">Smart Split &amp; Slip</span>}
      </span>
    </span>
  );
}
