"use client";

import { useEffect, useId, useRef } from "react";

const OUTLINE = "M200 25 245 48 292 52 314 93 352 119 349 164 368 200 349 236 352 281 314 307 292 348 245 352 200 375 155 352 108 348 86 307 48 281 51 236 32 200 51 164 48 119 86 93 108 52 155 48Z";
const STOPS = [
  [0, 0, 0, 0, 0], [.09, 24, 35, 115, 0], [.22, 38, 67, 196, 70],
  [.4, 45, 99, 249, 160], [.6, 40, 190, 255, 215],
  [.8, 151, 238, 255, 245], [1, 237, 255, 255, 255],
];

export default function OgAwardArt({ height = 150 }: { height?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const id = useId().replace(/:/g, "");
  const rim = `og-rim-${id}`;
  const metal = `og-metal-${id}`;
  const letters = `og-letters-${id}`;
  const face = `og-face-${id}`;
  const wideGlow = `og-wide-${id}`;
  const softGlow = `og-soft-${id}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const mask = document.createElement("canvas");
    mask.width = canvas.width;
    mask.height = canvas.height;
    const maskContext = mask.getContext("2d");
    if (!ctx || !maskContext) {
      console.error("OG-GB flame animation requires a 2D canvas context.");
      return;
    }

    const { width, height } = canvas;
    maskContext.setTransform(.296, 0, 0, .296, 20.8, 34.8);
    maskContext.strokeStyle = "#fff";
    maskContext.lineWidth = 19;
    maskContext.lineJoin = "round";
    maskContext.stroke(new Path2D(OUTLINE));
    const source = maskContext.getImageData(0, 0, width, height).data;
    let heat = new Float32Array(width * height);
    let next = new Float32Array(width * height);
    const pixels = ctx.createImageData(width, height);
    let timer: ReturnType<typeof setInterval> | undefined;
    let visible = false;

    function render() {
      if (!ctx) return;
      const time = performance.now() / 1000;
      for (let y = 0; y < height - 2; y++) {
        for (let x = 1; x < width - 1; x++) {
          const index = y * width + x;
          const below = index + width;
          next[index] = (heat[below] * .46 + heat[below + 1] * .21 + heat[below - 1] * .21 + heat[below + width] * .12) * .988;
          if (source[index * 4 + 3] > 0) {
            const ripple = (Math.sin(x * .2 + y * .13 - time * 1.7) + 1) / 2;
            next[index] = Math.max(next[index], (.46 + .17 * ripple) * source[index * 4 + 3] / 255);
          }
        }
      }
      const old = heat;
      heat = next;
      next = old;
      next.fill(0);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const index = y * width + x;
          const stream = Math.sin(x * .21 + y * .065 - time * 3 + 1.8 * Math.sin(x * .045 - y * .045 + time * 1.3));
          const ribbons = .25 + .75 * Math.pow((stream + 1) / 2, 1.7);
          const fade = Math.min(1, y / 30, x / 15, (width - 1 - x) / 15);
          const value = Math.min(1, heat[index] * ribbons * fade);
          let i = 1;
          while (i < STOPS.length - 1 && value > STOPS[i][0]) i++;
          const a = STOPS[i - 1];
          const b = STOPS[i];
          const mix = Math.max(0, Math.min(1, (value - a[0]) / (b[0] - a[0])));
          for (let channel = 1; channel < 5; channel++) {
            pixels.data[index * 4 + channel - 1] = a[channel] + (b[channel] - a[channel]) * mix;
          }
        }
      }
      ctx.putImageData(pixels, 0, 0);
    }
    function update() {
      if (timer) clearInterval(timer);
      timer = undefined;
      if (visible && !document.hidden) timer = setInterval(render, 35);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      update();
    });
    observer.observe(canvas);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      if (timer) clearInterval(timer);
    };
  }, []);

  return <span className="award-art og-award-art" role="img" aria-label="OG-GB award" style={{ display: "inline-block", position: "relative", width: height, height, maxWidth: "100%", verticalAlign: "middle" }}>
    <canvas ref={canvasRef} width={160} height={160} aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", filter: "drop-shadow(0 0 11px #168cff)" }} />
    <svg viewBox="0 0 400 400" aria-hidden="true" style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
      <defs>
        <linearGradient id={rim} x1="0" y1="0" x2=".8" y2="1"><stop stopColor="#f8ffff"/><stop offset=".18" stopColor="#8ca7c1"/><stop offset=".35" stopColor="#f2ffff"/><stop offset=".52" stopColor="#5a7291"/><stop offset=".7" stopColor="#d5faff"/><stop offset=".88" stopColor="#66829c"/><stop offset="1" stopColor="#ecffff"/></linearGradient>
        <linearGradient id={metal} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#476783"/><stop offset=".25" stopColor="#16283c"/><stop offset=".65" stopColor="#0b182c"/><stop offset="1" stopColor="#29485d"/></linearGradient>
        <linearGradient id={letters} x1="0" y1="0" x2="0" y2="1"><stop stopColor="#eaffff"/><stop offset=".38" stopColor="#83dcff"/><stop offset="1" stopColor="#3386d6"/></linearGradient>
        <radialGradient id={face} cx=".35" cy=".2" r=".9"><stop stopColor="#274968"/><stop offset=".48" stopColor="#101e34"/><stop offset="1" stopColor="#070d18"/></radialGradient>
        <filter id={wideGlow} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="18"/></filter>
        <filter id={softGlow} x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="8"/></filter>
      </defs>
      <g transform="translate(200 235) scale(.74) translate(-200 -200)">
        <path d={OUTLINE} fill="#168fff" stroke="#168fff" strokeWidth="15" opacity=".42" filter={`url(#${wideGlow})`}/>
        <path d={OUTLINE} fill="#45cfff" stroke="#45cfff" strokeWidth="9" opacity=".7" filter={`url(#${softGlow})`}/>
        <path d={OUTLINE} fill="#050c17" stroke="#122d42" strokeWidth="8"/>
        <path d="M200 40 242 61 282 65 303 101 336 123 332 163 350 200 332 237 336 277 303 299 282 335 242 339 200 360 158 339 118 335 97 299 64 277 68 237 50 200 68 163 64 123 97 101 118 65 158 61Z" fill={`url(#${rim})`} stroke="#d7f6ff" strokeWidth="2"/>
        <path d="M200 55 238 74 274 78 292 111 321 130 318 166 334 200 318 234 321 270 292 289 274 322 238 326 200 345 162 326 126 322 108 289 79 270 82 234 66 200 82 166 79 130 108 111 126 78 162 74Z" fill="#111f32" stroke="#394e67" strokeWidth="5"/>
        <path d="M200 65 235 83 268 86 285 117 312 135 309 169 324 200 309 231 312 265 285 283 268 314 235 317 200 335 165 317 132 314 115 283 88 265 91 231 76 200 91 169 88 135 115 117 132 86 165 83Z" fill={`url(#${metal})`} stroke="#83acc3" strokeWidth="1.5"/>
        <circle cx="200" cy="197" r="103" fill="#091422" stroke="#5d7d98" strokeWidth="3"/>
        <circle cx="200" cy="197" r="94" fill={`url(#${face})`} stroke="#aed5ec" strokeWidth="1.5"/>
        <path d="M117 153 A94 94 0 0 1 283 153 M117 241 A94 94 0 0 0 283 241" fill="none" stroke="#9bdcff" strokeWidth="2" opacity=".85"/>
        <path d="M105 199h19m152 0h19" stroke="#bce9fa" strokeWidth="3" strokeLinecap="round"/>
        <circle cx="200" cy="103" r="3" fill="#c6f4ff"/>
        <text x="200" y="221" textAnchor="middle" fill="#071321" stroke="#071321" strokeWidth="6" paintOrder="stroke" fontFamily="Arial,sans-serif" fontWeight="900" fontStyle="italic" fontSize="85" letterSpacing="-6">GB</text>
        <text x="200" y="219" textAnchor="middle" fill={`url(#${letters})`} fontFamily="Arial,sans-serif" fontWeight="900" fontStyle="italic" fontSize="85" letterSpacing="-6">GB</text>
        <path d="M109 261 291 261 279 291 121 291Z" fill="#080f1c" stroke="#a0b7c8" strokeWidth="2"/>
        <text x="200" y="281" textAnchor="middle" fill="#eaf7ff" fontFamily="Arial,sans-serif" fontWeight="bold" fontStyle="italic" fontSize="15" letterSpacing="4">ORIGINAL</text>
        <path d="M160 310 Q200 317 240 310" fill="none" stroke="#69ceff" opacity=".6" strokeWidth="2"/>
      </g>
    </svg>
  </span>;
}
