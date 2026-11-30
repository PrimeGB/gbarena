"use client";

import { useEffect, useRef } from "react";

export function rgbStreakDistance(time: number, offset: number, length: number, referenceLength: number) {
  return ((time * 100 + offset * 95) / referenceLength % 1) * length;
}

export default function AiCore({ thinking, motionOverride = false }: { thinking: boolean; motionOverride?: boolean }) {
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
    let traceLengths: number[] = [];
    const draw = () => {
      if (!width || !height) return;
      let traceIndex = 0;
      const x0 = width / 2;
      const y0 = height * .45;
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
      const flow = (time * .16) % 1;
      const hue = 187 + Math.sin(time * .3) * 8;
      const colors = ["#ff466b", "#57ff94", "#448aff", "#43eeff", "#e65cff"];
      const project = (column: number, row: number) => {
        const x = (column / columns - .5) * width * 4;
        const z = 100 + row / rows * 2200;
        const perspective = 500 / (z + 320);
        const wave = Math.sin(x / width * 4 + time * .3) * Math.cos(z / 540 - time * .2) * height * .23 * Math.min(z / 600, 1);
        return [x0 + x * perspective, height * .29 + (height * .68 + wave) * perspective];
      };
      const trace = (points: number[][], offset: number, color: string, base = true) => {
        const lengths = points.slice(1).map(([x, y], index) => Math.hypot(x - points[index][0], y - points[index][1]));
        const total = lengths.reduce((sum, length) => sum + length, 0);
        if (!total) return;
        const referenceLength = traceLengths[traceIndex] ?? total;
        traceLengths[traceIndex++] = referenceLength;
        const distance = rgbStreakDistance(time, offset, total, referenceLength);
        const tail = Math.max(0, distance - (active.current ? 125 : 95));
        const pointAt = (position: number) => {
          let remaining = position;
          for (let index = 0; index < lengths.length; index++) {
            if (remaining <= lengths[index]) {
              const fraction = lengths[index] ? remaining / lengths[index] : 0;
              return points[index].map((value, axis) => value + (points[index + 1][axis] - value) * fraction);
            }
            remaining -= lengths[index];
          }
          return points[points.length - 1];
        };
        if (base) {
          ctx.strokeStyle = `${color}66`;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          points.forEach(([x, y], index) => {
            if (index === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
        }
        const start = pointAt(tail);
        const finish = pointAt(distance);
        if (distance > tail) {
          const streak = ctx.createLinearGradient(start[0], start[1], finish[0], finish[1]);
          streak.addColorStop(0, `${color}00`);
          streak.addColorStop(.55, `${color}a0`);
          streak.addColorStop(1, color);
          ctx.save();
          ctx.strokeStyle = streak;
          ctx.lineWidth = active.current ? 4.5 : 3.5;
          ctx.shadowColor = color;
          ctx.shadowBlur = 18;
          ctx.beginPath();
          ctx.moveTo(start[0], start[1]);
          let travelled = 0;
          lengths.forEach((length, index) => {
            travelled += length;
            if (travelled > tail && travelled < distance) ctx.lineTo(points[index + 1][0], points[index + 1][1]);
          });
          ctx.lineTo(finish[0], finish[1]);
          ctx.stroke();
          ctx.fillStyle = "#eaffff";
          ctx.fillRect(finish[0] - 1.5, finish[1] - 1.5, 3, 3);
          ctx.restore();
        }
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
        ctx.strokeStyle = column % 5 === 0 ? `hsla(${hue},80%,70%,.6)` : "#5abed75c";
        ctx.beginPath();
        for (let row = rows; row >= 0; row--) {
          const [x, y] = project(column, row + flow);
          if (row === rows) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        if (column % 2 === 0) {
          const points = Array.from({ length: rows + 1 }, (_, row) => project(column, rows - row + flow));
          trace(points, column * .7, colors[(column / 2) % colors.length], false);
        }
      }
      const plateWidth = Math.min(width * .56, 500);
      const plateHeight = Math.min(Math.max(height * .44, 110), 270);
      const left = (width - plateWidth) / 2;
      for (let index = 0; index < 6; index++) {
        const top = height * (.12 + index * .065);
        const end = y0 + (index - 2.5) * height * .042;
        const points = [[0, top], [left * .48, top], [left * .78, end], [left - 8, end]];
        trace(points, index * .6, colors[index % colors.length]);
        trace(points.map(([x, y]) => [width - x, y]), index * .6 + .4, colors[(index + 2) % colors.length]);
        trace([...points].reverse(), index * .9 + 1.5, colors[(index + 3) % colors.length], false);
        trace(points.map(([x, y]) => [width - x, y]).reverse(), index * .9 + 2, colors[(index + 4) % colors.length], false);
        ctx.fillStyle = "#91dbe9";
        ctx.fillRect(left - 11, end - 2, 4, 4);
        ctx.fillRect(width - left + 7, end - 2, 4, 4);
      }
      for (let index = 0; index < 6; index++) {
        const x = width * (.37 + index * .052);
        const bend = x + (index % 2 ? 18 : -18);
        const top = y0 - plateHeight / 2 - 12;
        trace([[x, 0], [x, top * .5], [bend, top * .7], [bend, top]], index * .7, colors[(index + 1) % colors.length]);
        const bottom = y0 + plateHeight / 2;
        trace([[bend, bottom], [bend, bottom + height * .08], [x, bottom + height * .12], [x, height]], index * .8, colors[(index + 3) % colors.length]);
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
      traceLengths = [];
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw();
    };
    const updateMotion = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      if (!motion.matches || motionOverride) frame = requestAnimationFrame(animate);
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
  }, [motionOverride]);

  return <div className={`gai-fluid-core ${thinking ? "gai-thinking" : ""} ${motionOverride ? "gai-motion-override" : ""}`} aria-hidden="true">
    <canvas ref={canvas} />
    <div className="gai-core-plate">
      <svg viewBox="0 0 360 180" preserveAspectRatio="none" focusable="false">
        <defs><linearGradient id="gai-rgb-frame"><stop stopColor="#ff466b" /><stop offset=".25" stopColor="#57ff94" /><stop offset=".5" stopColor="#448aff" /><stop offset=".75" stopColor="#43eeff" /><stop offset="1" stopColor="#e65cff" /></linearGradient></defs>
        <path d="M28 8H92L108 22H252L268 8H332L352 28V64L344 76V104L352 116V152L332 172H268L252 158H108L92 172H28L8 152V116L16 104V76L8 64V28Z" />
        <path className="gai-plate-inner" d="M32 16H88L104 30H256L272 16H328L344 32V60L336 74V106L344 120V148L328 164H272L256 150H104L88 164H32L16 148V120L24 106V74L16 60V32Z" />
        <path className="gai-plate-pulse" d="M28 8H92L108 22H252L268 8H332L352 28V64L344 76V104L352 116V152L332 172H268L252 158H108L92 172H28L8 152V116L16 104V76L8 64V28Z" />
      </svg>
      <strong>GB-AI</strong><span>GAMEBATTLES CORE</span>
    </div>
  </div>;
}
