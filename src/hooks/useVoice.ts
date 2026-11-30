"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

// Minimal typings for the Web Speech API (not in lib.dom for all TS versions).
interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type VoiceStatus = "off" | "listening" | "thinking" | "speaking";

interface Options {
  onUtterance: (text: string) => void;
  /** Called when the user starts talking over the assistant. */
  onBargeIn: () => void;
}

const noopSubscribe = () => () => {};
const browserSupportsVoice = () => {
  const w = window as unknown as Record<string, unknown>;
  return !!(w.SpeechRecognition || w.webkitSpeechRecognition) && "speechSynthesis" in window;
};

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(Boolean);

export function useVoice({ onUtterance, onBargeIn }: Options) {
  const [status, setStatus] = useState<VoiceStatus>("off");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const supported = useSyncExternalStore(noopSubscribe, browserSupportsVoice, () => true);

  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const activeRef = useRef(false);
  const statusRef = useRef<VoiceStatus>("off");
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  // TTS state
  const queueRef = useRef<string[]>([]);
  const bufferRef = useRef("");
  const speakingTextRef = useRef("");
  const streamOpenRef = useRef(false);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);

  const handlersRef = useRef({ onUtterance, onBargeIn });
  useEffect(() => {
    handlersRef.current = { onUtterance, onBargeIn };
  }, [onUtterance, onBargeIn]);

  const setS = useCallback((s: VoiceStatus) => {
    statusRef.current = s;
    setStatus(s);
  }, []);

  useEffect(() => {
    const pick = () => {
      const voices = speechSynthesis.getVoices();
      voiceRef.current =
        voices.find((v) => /natural|neural/i.test(v.name) && v.lang.startsWith("en")) ??
        voices.find((v) => v.name === "Google US English") ??
        voices.find((v) => v.lang === "en-US") ??
        null;
    };
    if ("speechSynthesis" in window) {
      pick();
      speechSynthesis.addEventListener("voiceschanged", pick);
      return () => speechSynthesis.removeEventListener("voiceschanged", pick);
    }
  }, []);

  // ---------- Text-to-speech ----------
  const speakNext = useCallback(() => {
    const step = () => {
      const next = queueRef.current.shift();
      if (!next) {
        speakingTextRef.current = "";
        if (activeRef.current) setS(streamOpenRef.current ? "thinking" : "listening");
        return;
      }
      const u = new SpeechSynthesisUtterance(next);
      if (voiceRef.current) u.voice = voiceRef.current;
      u.rate = 1.05;
      speakingTextRef.current = next;
      u.onend = step;
      u.onerror = step;
      setS("speaking");
      speechSynthesis.speak(u);
    };
    step();
  }, [setS]);

  const enqueue = useCallback(
    (sentence: string) => {
      const clean = sentence.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
      if (!clean) return;
      queueRef.current.push(clean);
      if (!speechSynthesis.speaking && !speechSynthesis.pending) speakNext();
    },
    [speakNext],
  );

  /** Feed streamed tokens; whole sentences are spoken as soon as they complete. */
  const feed = useCallback(
    (delta: string) => {
      if (!activeRef.current) return;
      streamOpenRef.current = true;
      bufferRef.current += delta;
      const parts = bufferRef.current.split(/(?<=[.!?:])\s+/);
      bufferRef.current = parts.pop() ?? "";
      parts.forEach(enqueue);
    },
    [enqueue],
  );

  const endStream = useCallback(() => {
    streamOpenRef.current = false;
    if (bufferRef.current.trim()) enqueue(bufferRef.current);
    bufferRef.current = "";
    if (!speechSynthesis.speaking && !queueRef.current.length && activeRef.current) setS("listening");
  }, [enqueue, setS]);

  const stopSpeaking = useCallback(() => {
    queueRef.current = [];
    bufferRef.current = "";
    streamOpenRef.current = false;
    speakingTextRef.current = "";
    if ("speechSynthesis" in window) speechSynthesis.cancel();
  }, []);

  const replaceSpeech = useCallback(
    (text: string) => {
      stopSpeaking();
      if (!activeRef.current) return;
      text.split(/(?<=[.!?])\s+/).forEach(enqueue);
    },
    [stopSpeaking, enqueue],
  );

  const setThinking = useCallback(() => {
    if (activeRef.current) setS("thinking");
  }, [setS]);

  // ---------- Speech recognition ----------
  const isEcho = (heard: string) => {
    // The mic can pick up our own TTS. Ignore interim text that's mostly words we're currently saying.
    const spoken = new Set(words(speakingTextRef.current + " " + queueRef.current.join(" ")));
    const w = words(heard);
    if (!w.length || !spoken.size) return false;
    return w.filter((x) => spoken.has(x)).length / w.length >= 0.6;
  };

  const start = useCallback(async () => {
    setError(null);
    const w = window as unknown as Record<string, new () => SpeechRecognitionLike>;
    const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Ctor) {
      setError("Voice needs the Web Speech API (Chrome, Edge or Safari).");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.7;
      ctx.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;
    } catch {
      setError("Microphone permission was denied.");
      return;
    }

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = "en-US";
    rec.onresult = (e) => {
      let interimText = "";
      let finalText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interimText += r[0].transcript;
      }
      const assistantBusy = statusRef.current === "speaking" || statusRef.current === "thinking";
      const heard = (finalText || interimText).trim();

      if (assistantBusy && heard) {
        if (isEcho(heard)) return;
        // Require a couple of words so coughs / "mm" don't cut the agent off.
        if (words(heard).length >= 2 || finalText) {
          stopSpeaking();
          handlersRef.current.onBargeIn();
          setS("listening");
        } else {
          return;
        }
      }
      setInterim(interimText);
      if (finalText.trim()) {
        setInterim("");
        setS("thinking");
        handlersRef.current.onUtterance(finalText.trim());
      }
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed") {
        setError("Microphone permission was denied.");
        activeRef.current = false;
        setS("off");
      }
    };
    // Chrome ends recognition after silence; keep it alive while voice mode is on.
    rec.onend = () => {
      if (activeRef.current) {
        try {
          rec.start();
        } catch {}
      }
    };
    recRef.current = rec;
    activeRef.current = true;
    rec.start();
    setS("listening");
  }, [setS, stopSpeaking]);

  const stop = useCallback(() => {
    activeRef.current = false;
    recRef.current?.abort();
    recRef.current = null;
    stopSpeaking();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    analyserRef.current = null;
    setInterim("");
    setS("off");
  }, [setS, stopSpeaking]);

  useEffect(() => () => stop(), [stop]);

  return {
    status,
    interim,
    error,
    supported,
    analyserRef,
    start,
    stop,
    feed,
    endStream,
    replaceSpeech,
    stopSpeaking,
    setThinking,
  };
}
