"use client";

import { useEffect, useRef } from "react";

export default function AiOrb({ thinking }: { thinking: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef(thinking);
  useEffect(() => { active.current = thinking; }, [thinking]);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) {
      console.error("GB-AI orb: Canvas rendering is unavailable.");
      return;
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const particles = Array.from({ length: 1800 }, (_, index) => {
      const y = 1 - 2 * index / 1799;
      const angle = index * Math.PI * (3 - Math.sqrt(5));
      const ring = Math.sqrt(1 - y * y);
      return { x: Math.cos(angle) * ring, y, z: Math.sin(angle) * ring, phase: angle };
    });
    let frame = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    let time = 0;
    const draw = () => {
      if (!width || !height) return;
      const x0 = width / 2;
      const y0 = height / 2;
      const radius = Math.min(width * .34, height * .38);
      ctx.clearRect(0, 0, width, height);
      const halo = ctx.createRadialGradient(x0, y0, radius * .25, x0, y0, radius * 1.5);
      halo.addColorStop(0, "#188db21a");
      halo.addColorStop(.6, "#21cce322");
      halo.addColorStop(.8, "#14678c14");
      halo.addColorStop(1, "#04203600");
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, width, height);
      const rotation = time * .13;
      const tilt = .24 + Math.sin(time * .16) * .12;
      const cy = Math.cos(rotation);
      const sy = Math.sin(rotation);
      const cx = Math.cos(tilt);
      const sx = Math.sin(tilt);
      ctx.globalCompositeOperation = "lighter";
      for (const [index, point] of particles.entries()) {
        if (width < 450 && index % 2) continue;
        const wave = 1 + .035 * Math.sin(point.phase * .8 + time * .8) + (active.current ? .018 * Math.sin(time * 3 + point.y * 12) : 0);
        const x = point.x * cy + point.z * sy;
        const z = point.z * cy - point.x * sy;
        const y = point.y * cx - z * sx;
        const depth = z * cx + point.y * sx;
        const scale = 3 / (3 - depth * .4);
        const px = x0 + x * radius * scale * wave;
        const py = y0 + y * radius * scale * wave;
        const brightness = .16 + (depth + 1) * .32;
        const size = (depth + 1) * .6 + .5;
        ctx.fillStyle = `rgba(103,224,255,${brightness})`;
        ctx.fillRect(px, py, size, size);
        if (index % 19 === 0 && depth > 0) {
          ctx.strokeStyle = `rgba(71,194,240,${brightness * .35})`;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(point.phase + time * .2) * 13, py + Math.sin(point.phase + time * .2) * 13);
          ctx.stroke();
        }
      }
      ctx.globalCompositeOperation = "source-over";
      for (let orbit = 0; orbit < 3; orbit++) {
        ctx.save();
        ctx.translate(x0, y0);
        ctx.rotate((orbit - 1) * .65 + time * (orbit === 1 ? -.025 : .02));
        ctx.strokeStyle = orbit === 1 ? "#62e1ff66" : "#56b9e32e";
        ctx.lineWidth = orbit === 1 ? 1 : .7;
        ctx.beginPath();
        ctx.ellipse(0, 0, radius * (1.2 + orbit * .08), radius * .37, 0, 0, Math.PI * 2);
        ctx.stroke();
        const angle = time * (.3 + orbit * .12) + orbit * 2;
        const px = Math.cos(angle) * radius * (1.2 + orbit * .08);
        const py = Math.sin(angle) * radius * .37;
        ctx.shadowBlur = 15;
        ctx.shadowColor = "#6ce8ff";
        ctx.fillStyle = "#c3faff";
        ctx.beginPath();
        ctx.arc(px, py, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.save();
      ctx.translate(x0, y0);
      ctx.rotate(-time * .04);
      ctx.setLineDash([2, 14]);
      ctx.strokeStyle = "#3a8caf44";
      ctx.beginPath();
      ctx.arc(0, 0, radius * 1.38, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    };
    const animate = (now: number) => {
      frame = requestAnimationFrame(animate);
      if (document.hidden || now - last < 32) return;
      time += Math.min((now - last) / 1000, .05);
      last = now;
      draw();
    };
    const resize = () => {
      const bounds = element.getBoundingClientRect();
      width = bounds.width;
      height = bounds.height;
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw();
    };
    const updateMotion = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      if (!motion.matches) frame = requestAnimationFrame(animate);
      else draw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    motion.addEventListener("change", updateMotion);
    updateMotion();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      motion.removeEventListener("change", updateMotion);
    };
  }, []);

  return <div className={`gai-reactor ${thinking ? "gai-thinking" : ""}`} aria-hidden="true">
    <canvas ref={canvas} />
    <div className="gai-reactor-title"><strong>GB-AI</strong><span>GAMEBATTLES CORE</span></div>
    <div className="gai-reactor-floor" />
  </div>;
}
