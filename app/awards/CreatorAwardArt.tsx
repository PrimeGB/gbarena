"use client";

import { useId } from "react";

export default function CreatorAwardArt({ name, height = 150 }: { name: "GB Affiliate" | "GB Ambassador"; height?: number }) {
  const id = useId().replace(/:/g, "");
  const affiliate = name === "GB Affiliate";
  const metal = `creator-metal-${id}`;
  const glow = `creator-glow-${id}`;

  return (
    <svg viewBox="0 0 240 190" role="img" aria-label={name} className="award-art" style={{ width: "100%", height }}>
      <defs>
        <linearGradient id={metal} x1="0" y1="0" x2="1" y2="1">
          {affiliate ? <>
            <stop stopColor="#f4fcff" /><stop offset=".25" stopColor="#86cbe6" /><stop offset=".5" stopColor="#38657e" /><stop offset=".73" stopColor="#e9faff" /><stop offset="1" stopColor="#39738b" />
          </> : <>
            <stop stopColor="#fff4c2" /><stop offset=".25" stopColor="#e5b34f" /><stop offset=".5" stopColor="#855019" /><stop offset=".74" stopColor="#ffe7a0" /><stop offset="1" stopColor="#a96921" />
          </>}
        </linearGradient>
        <radialGradient id={glow}><stop stopColor={affiliate ? "#47d7ff" : "#ffd063"} stopOpacity=".4" /><stop offset="1" stopColor={affiliate ? "#47d7ff" : "#ffd063"} stopOpacity="0" /></radialGradient>
      </defs>
      <ellipse cx="120" cy="93" rx="112" ry="91" fill={`url(#${glow})`} />
      {affiliate ? <>
        <path d="M66 110 Q40 85 66 56 M174 110 Q200 85 174 56" fill="none" stroke="#52cdeb" strokeWidth="3" strokeLinecap="round" />
        <path d="M53 120 Q17 84 53 46 M187 120 Q223 84 187 46" fill="none" stroke="#a9edff" strokeOpacity=".65" strokeWidth="2" strokeLinecap="round" />
        <path d="M120 15 L151 47 L140 100 L120 127 L100 100 L89 47 Z" fill={`url(#${metal})`} stroke="#06131e" strokeWidth="3" strokeLinejoin="round" />
        <path d="M120 27 L140 49 L132 91 L120 109 L108 91 L100 49 Z" fill="#08283b" stroke="#a5eaff" strokeWidth="1.5" />
        <path d="M120 37 L125 58 L146 63 L125 68 L120 89 L115 68 L94 63 L115 58 Z" fill="#b9f5ff" stroke="#39c7eb" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="120" cy="63" r="5" fill="#fff" />
        <path d="M101 104 L83 139 L157 139 L139 104 L120 127 Z" fill={`url(#${metal})`} stroke="#071521" strokeWidth="3" strokeLinejoin="round" />
        <path d="M73 139 H167 L175 150 H65 Z M58 152 H182 L189 165 H51 Z" fill={`url(#${metal})`} stroke="#071521" strokeWidth="3" strokeLinejoin="round" />
        <path d="M68 153 H172" stroke="#effcff" strokeWidth="1.5" />
        <text x="120" y="162" textAnchor="middle" fill="#061a26" fontFamily="Tahoma, sans-serif" fontSize="8" fontWeight="900" letterSpacing="2">AFFILIATE</text>
        <path d="M38 31 v9 m-4.5-4.5 h9 M196 104 v7 m-3.5-3.5 h7" stroke="#d7faff" strokeWidth="1.8" />
      </> : <>
        <path d="M120 10 L124 24 L138 19 L132 32 L145 38 L130 40 L120 53 L110 40 L95 38 L108 32 L102 19 L116 24 Z" fill={`url(#${metal})`} stroke="#291305" strokeWidth="2" strokeLinejoin="round" />
        {[false, true].map((flip) => <g key={String(flip)} transform={flip ? "translate(240 0) scale(-1 1)" : undefined}>
          <path d="M88 128 Q49 113 49 67 M72 120 Q51 110 43 98 M66 109 Q46 99 42 88 M62 95 Q43 83 45 74 M62 82 Q47 68 51 59" fill="none" stroke={`url(#${metal})`} strokeWidth="5" strokeLinecap="round" />
          <path d="M50 71 Q31 67 34 52 Q49 54 54 66 M47 92 Q28 91 27 76 Q43 76 49 86 M55 110 Q36 112 31 98 Q46 95 56 105 M70 124 Q53 131 44 119 Q57 112 70 119" fill={`url(#${metal})`} stroke="#331907" strokeWidth="1.5" />
        </g>)}
        <path d="M120 38 L151 55 L151 91 Q150 121 120 137 Q90 121 89 91 L89 55 Z" fill="#351011" stroke={`url(#${metal})`} strokeWidth="4" strokeLinejoin="round" />
        <path d="M120 46 L142 59 L142 90 Q142 112 120 125 Q98 112 98 90 L98 59 Z" fill="#791d1b" stroke="#f4cf77" strokeWidth="1.5" />
        <rect x="110" y="57" width="20" height="39" rx="10" fill={`url(#${metal})`} stroke="#2b1409" strokeWidth="2" />
        <path d="M113 67 H127 M113 74 H127 M113 81 H127 M103 85 Q103 105 120 105 Q137 105 137 85 M120 105 V114 M111 114 H129" fill="none" stroke="#ffe8aa" strokeWidth="2" strokeLinecap="round" />
        <path d="M77 135 Q120 147 163 135 L158 151 Q120 161 82 151 Z" fill={`url(#${metal})`} stroke="#2b1409" strokeWidth="2.5" />
        <text x="120" y="148" textAnchor="middle" fill="#2c160a" fontFamily="Tahoma, sans-serif" fontSize="8" fontWeight="900" letterSpacing="1.4">AMBASSADOR</text>
        <path d="M42 35 v8 m-4-4 h8 M198 41 v8 m-4-4 h8 M178 123 v7 m-3.5-3.5 h7" stroke="#fff1bc" strokeWidth="1.8" />
      </>}
    </svg>
  );
}
