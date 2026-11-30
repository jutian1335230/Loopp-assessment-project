"use client";

import { useEffect, useRef, type RefObject } from "react";
import type { VoiceStatus } from "@/hooks/useVoice";

const COLORS: Record<VoiceStatus, string> = {
  off: "#52525b",
  listening: "#34d399",
  thinking: "#fbbf24",
  speaking: "#a78bfa",
};

/**
 * Mic waveform from the live AnalyserNode while listening. Browser TTS output
 * can't be tapped, so while the agent speaks we render a synthetic wave instead.
 */
export function Waveform({
  analyserRef,
  status,
  height = 72,
}: {
  analyserRef: RefObject<AnalyserNode | null>;
  status: VoiceStatus;
  height?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    const data = new Uint8Array(1024);
    const bars = 56;

    const draw = (t: number) => {
      const dpr = window.devicePixelRatio || 1;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== w * dpr) {
        canvas.width = w * dpr;
        canvas.height = h * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const s = statusRef.current;
      const analyser = analyserRef.current;
      const levels: number[] = new Array(bars).fill(0);

      if (s === "speaking") {
        for (let i = 0; i < bars; i++) {
          const x = i / bars;
          levels[i] =
            0.25 +
            0.55 * Math.abs(Math.sin(t / 180 + x * 9) * Math.sin(t / 430 + x * 3.3)) *
              Math.sin(Math.PI * x);
        }
      } else if (s === "thinking") {
        for (let i = 0; i < bars; i++) levels[i] = 0.08 + 0.12 * (0.5 + 0.5 * Math.sin(t / 250 - i / 3));
      } else if (analyser && s === "listening") {
        analyser.getByteTimeDomainData(data);
        const step = Math.floor(analyser.fftSize / bars);
        for (let i = 0; i < bars; i++) {
          let peak = 0;
          for (let j = 0; j < step; j++) peak = Math.max(peak, Math.abs(data[i * step + j] - 128) / 128);
          levels[i] = Math.min(1, 0.04 + peak * 2.4);
        }
      } else {
        levels.fill(0.04);
      }

      const gap = 3;
      const bw = (w - gap * (bars - 1)) / bars;
      ctx.fillStyle = COLORS[s];
      for (let i = 0; i < bars; i++) {
        const bh = Math.max(3, levels[i] * h);
        const x = i * (bw + gap);
        const y = (h - bh) / 2;
        ctx.globalAlpha = 0.55 + 0.45 * levels[i];
        ctx.beginPath();
        ctx.roundRect(x, y, bw, bh, bw / 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [analyserRef]);

  return <canvas ref={canvasRef} className="w-full" style={{ height }} aria-hidden />;
}
