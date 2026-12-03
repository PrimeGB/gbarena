"use client";

import { useId } from "react";

export default function OgAwardArt({ height = 150 }: { height?: number }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 240 180" role="img" aria-label="OG-GB legacy award" className="award-art" style={{ width: "100%", height }}>
      <defs>
        <linearGradient id={`og-metal-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff1ba" /><stop offset=".25" stopColor="#c7943d" /><stop offset=".5" stopColor="#59300f" /><stop offset=".75" stopColor="#f3cf75" /><stop offset="1" stopColor="#875322" />
        </linearGradient>
        <radialGradient id={`og-glow-${id}`}><stop stopColor="#f4b946" stopOpacity=".4" /><stop offset="1" stopColor="#f4b946" stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="120" cy="90" rx="116" ry="87" fill={`url(#og-glow-${id})`} />
      <path d="M75 41 22 58 47 76 16 92 69 102 M165 41 218 58 193 76 224 92 171 102" fill="none" stroke={`url(#og-metal-${id})`} strokeWidth="8" strokeLinejoin="round" />
      <path d="M120 12 170 31 182 74 168 124 120 159 72 124 58 74 70 31Z" fill="#160e0b" stroke={`url(#og-metal-${id})`} strokeWidth="5" strokeLinejoin="round" />
      <path d="M120 23 160 39 170 75 158 116 120 145 82 116 70 75 80 39Z" fill="#34100e" stroke="#f1d08a" strokeWidth="1.5" />
      <path d="M82 44 120 28 158 44 163 75 77 75Z" fill="#771b17" opacity=".8" />
      <text x="120" y="67" textAnchor="middle" fill="#fff1c1" fontFamily="Georgia, serif" fontSize="30" fontWeight="bold" letterSpacing="2">OG</text>
      <path d="M72 82 168 82 158 115 120 138 82 115Z" fill="#0b1722" stroke="#cda652" strokeWidth="2" />
      <text x="120" y="109" textAnchor="middle" fill="#f3d185" fontFamily="Tahoma, sans-serif" fontSize="19" fontWeight="900" letterSpacing="3">GB</text>
      <path d="M56 138 184 138 175 157 65 157Z" fill={`url(#og-metal-${id})`} stroke="#1b100b" strokeWidth="2" />
      <text x="120" y="151" textAnchor="middle" fill="#24150b" fontFamily="Tahoma, sans-serif" fontSize="8" fontWeight="900" letterSpacing="2">ORIGINAL LEGACY</text>
      <path d="M43 32v9m-4.5-4.5h9m158 70v8m-4-4h8" stroke="#fff1bc" strokeWidth="2" />
    </svg>
  );
}
