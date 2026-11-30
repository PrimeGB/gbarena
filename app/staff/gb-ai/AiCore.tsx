"use client";

import { useEffect, useRef } from "react";

export default function AiCore({ thinking }: { thinking: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef(thinking);
  useEffect(() => { active.current = thinking; }, [thinking]);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext("2d");
    if (!element || !ctx) {
      console.error("GB-AI core: Canvas rendering is unavailable.");
      return;
    }
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    let last = 0;
    let width = 0;
    let height = 0;
    let time = 0;
    const draw = () => {
      if (!width || !height) return;
      const x0 = width / 2;
      const y0 = height * .43;
      const radius = Math.min(width * .42, height * .55);
      ctx.clearRect(0, 0, width, height);
      const halo = ctx.createRadialGradient(x0, y0, radius * .25, x0, y0, radius * 1.5);
      halo.addColorStop(0, "#188db21a");
      halo.addColorStop(.6, "#21cce322");
      halo.addColorStop(.8, "#14678c14");
      halo.addColorStop(1, "#04203600");
      ctx.fillStyle = halo;
      ctx.fillRect(0, 0, width, height);
      const columns = width < 450 ? 24 : 40;
      const rows = 32;
      const flow = (time * .45) % 1;
      const hue = 187 + Math.sin(time * .3) * 14;
      const project = (column: number, row: number) => {
        const x = (column / columns - .5) * width * 4;
        const z = 100 + row / rows * 2200;
        const perspective = 500 / (z + 320);
        const wave = Math.sin(x / width * 2.5 + time * .7) * Math.cos(z / 460 - time * .5) * height * .12;
        return [x0 + x * perspective, height * .46 + (height * .58 + wave) * perspective];
      };
      ctx.globalCompositeOperation = "lighter";
      ctx.lineWidth = .8;
      for (let row = 0; row <= rows; row++) {
        ctx.strokeStyle = `hsla(${hue},75%,66%,${.15 + (1 - row / rows) * .4})`;
        ctx.beginPath();
        for (let column = 0; column <= columns; column++) {
          const [x, y] = project(column, row + flow);
          if (column === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      for (let column = 0; column <= columns; column++) {
        ctx.strokeStyle = column % 5 === 0 ? `hsla(${hue},80%,70%,.5)` : "#5abed740";
        ctx.beginPath();
        for (let row = rows; row >= 0; row--) {
          const [x, y] = project(column, row + flow);
          if (row === rows) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        if (column % 3 === 0) {
          const [x, y] = project(column, ((time * 3 + column * 2.7) % rows));
          ctx.fillStyle = "#c2fbff";
          ctx.fillRect(x - 1, y - 1, 2, 2);
        }
      }
      const plateWidth = Math.min(width * .7, 410);
      const left = (width - plateWidth) / 2 - 10;
      const trace = (points: number[][], offset: number) => {
        ctx.strokeStyle = `hsla(${hue},55%,65%,.35)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        points.forEach(([x, y], index) => {
          if (index === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        const progress = (time * (active.current ? .8 : .3) + offset) % (points.length - 1);
        const segment = Math.floor(progress);
        const fraction = progress - segment;
        const start = points[segment];
        const finish = points[segment + 1];
        ctx.save();
        ctx.shadowColor = "#73edff";
        ctx.shadowBlur = 13;
        ctx.fillStyle = "#a7f7ff";
        ctx.beginPath();
        ctx.arc(start[0] + (finish[0] - start[0]) * fraction, start[1] + (finish[1] - start[1]) * fraction, 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };
      for (let index = 0; index < 6; index++) {
        const top = height * (.13 + index * .07);
        const end = y0 + (index - 2.5) * height * .042;
        const points = [[0, top], [left * .38, top], [left * .72, end], [left, end]];
        trace(points, index * .6);
        trace(points.map(([x, y]) => [width - x, y]), index * .6 + .4);
      }
      for (let index = 0; index < 6; index++) {
        const x = width * (.35 + index * .06);
        trace([[x, 0], [x, height * .14], [x + (index % 2 ? 15 : -15), height * .2], [x + (index % 2 ? 15 : -15), height * .28]], index * .7);
      }
      ctx.globalCompositeOperation = "source-over";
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

  return <div className={`gai-fluid-core ${thinking ? "gai-thinking" : ""}`} aria-hidden="true">
    <canvas ref={canvas} />
    <div className="gai-core-plate">
      <svg viewBox="0 0 360 180" preserveAspectRatio="none" focusable="false">
        <path d="M28 8H92L108 22H252L268 8H332L352 28V64L344 76V104L352 116V152L332 172H268L252 158H108L92 172H28L8 152V116L16 104V76L8 64V28Z" />
        <path className="gai-plate-inner" d="M32 16H88L104 30H256L272 16H328L344 32V60L336 74V106L344 120V148L328 164H272L256 150H104L88 164H32L16 148V120L24 106V74L16 60V32Z" />
      </svg>
      <strong>GB-AI</strong><span>GAMEBATTLES CORE</span>
    </div>
  </div>;
}
