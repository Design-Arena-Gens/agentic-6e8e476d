"use client";

import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

type GameStatus = "idle" | "showing" | "input" | "lost" | "won" | "buffer";

const PAD_CONFIG = [
  {
    id: 0,
    baseColor: "from-emerald-400 to-emerald-600",
    glow: "shadow-emerald-500/60",
    label: "Top Left",
  },
  {
    id: 1,
    baseColor: "from-cyan-400 to-cyan-600",
    glow: "shadow-cyan-500/60",
    label: "Top Right",
  },
  {
    id: 2,
    baseColor: "from-amber-400 to-amber-600",
    glow: "shadow-amber-500/60",
    label: "Bottom Left",
  },
  {
    id: 3,
    baseColor: "from-rose-400 to-rose-600",
    glow: "shadow-rose-500/60",
    label: "Bottom Right",
  },
] as const;

const PAD_FREQUENCIES = [415, 310, 252, 209];
const WIN_LEVEL = 20;
const DISPLAY_TONE_DURATION = 520;
const DISPLAY_GAP_DURATION = 160;

const randomPad = () => Math.floor(Math.random() * PAD_CONFIG.length);

export default function Home() {
  const [sequence, setSequence] = useState<number[]>([]);
  const [status, setStatus] = useState<GameStatus>("idle");
  const [playerIndex, setPlayerIndex] = useState(0);
  const [activePad, setActivePad] = useState<number | null>(null);
  const [message, setMessage] = useState("Watch, remember, repeat.");
  const [level, setLevel] = useState(0);
  const [highScore, setHighScore] = useState(0);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const timeoutsRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const updateLevel = useCallback((nextLevel: number) => {
    setLevel(nextLevel);
    setHighScore((prev) => {
      if (nextLevel > prev) {
        if (typeof window !== "undefined") {
          window.localStorage.setItem("simon-high-score", `${nextLevel}`);
        }
        return nextLevel;
      }
      return prev;
    });
  }, []);

  const clearScheduled = useCallback(() => {
    timeoutsRef.current.forEach(clearTimeout);
    timeoutsRef.current = [];
  }, []);

  const scheduleTimeout = useCallback(
    (fn: () => void, delay: number) => {
      const timeout = setTimeout(() => {
        fn();
        timeoutsRef.current = timeoutsRef.current.filter((t) => t !== timeout);
      }, delay);
      timeoutsRef.current.push(timeout);
      return timeout;
    },
    []
  );

  const ensureAudioContext = useCallback(async () => {
    if (typeof window === "undefined" || !soundEnabled) {
      return null;
    }
    if (!audioCtxRef.current) {
      const AudioContextCtor =
        window.AudioContext ??
        (window as typeof window & {
          webkitAudioContext?: typeof AudioContext;
        }).webkitAudioContext;
      if (!AudioContextCtor) {
        return null;
      }
      audioCtxRef.current = new AudioContextCtor();
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch {
        // ignored
      }
    }
    return ctx;
  }, [soundEnabled]);

  const playTone = useCallback(
    async (padIndex: number, duration = DISPLAY_TONE_DURATION) => {
      if (!soundEnabled) {
        return;
      }
      const ctx = await ensureAudioContext();
      if (!ctx) {
        return;
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const now = ctx.currentTime;
      osc.type = "sine";
      osc.frequency.setValueAtTime(PAD_FREQUENCIES[padIndex], now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.32, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(
        0.001,
        now + duration / 1000 - 0.04
      );
      gain.connect(ctx.destination);
      osc.connect(gain);
      osc.start(now);
      osc.stop(now + duration / 1000);
    },
    [ensureAudioContext, soundEnabled]
  );

  const flashPad = useCallback(
    (padIndex: number, toneDuration = 260) => {
      setActivePad(padIndex);
      playTone(padIndex, toneDuration);
      scheduleTimeout(() => {
        setActivePad((current) => (current === padIndex ? null : current));
      }, Math.min(toneDuration, 250));
    },
    [playTone, scheduleTimeout]
  );

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const storedRaw = window.localStorage.getItem("simon-high-score") ?? "0";
    const stored = Number.parseInt(storedRaw, 10);
    if (!Number.isNaN(stored) && stored > 0) {
      startTransition(() => {
        setHighScore(stored);
      });
    }
    return () => {
      clearScheduled();
      audioCtxRef.current?.close().catch(() => undefined);
    };
  }, [clearScheduled]);

  useEffect(() => {
    if (status !== "showing" || sequence.length === 0) {
      return;
    }

    const totalDelay =
      400 + sequence.length * (DISPLAY_TONE_DURATION + DISPLAY_GAP_DURATION);

    scheduleTimeout(() => {
      setActivePad(null);
      setStatus("input");
      setMessage("Your turn. Tap the pads in order.");
      setPlayerIndex(0);
    }, totalDelay);

    sequence.forEach((pad, index) => {
      const startDelay =
        400 + index * (DISPLAY_TONE_DURATION + DISPLAY_GAP_DURATION);
      scheduleTimeout(() => {
        setActivePad(pad);
        playTone(pad);
      }, startDelay);
      scheduleTimeout(() => {
        setActivePad((current) => (current === pad ? null : current));
      }, startDelay + DISPLAY_TONE_DURATION - 50);
    });
  }, [playTone, scheduleTimeout, sequence, status]);

  const handleStart = async () => {
    clearScheduled();
    await ensureAudioContext();
    setSequence([randomPad()]);
    setStatus("showing");
    setPlayerIndex(0);
    updateLevel(1);
    setActivePad(null);
    setMessage("Watch the pattern.");
  };

  const queueNextLevel = useCallback(() => {
    scheduleTimeout(() => {
      setSequence((prev) => {
        const nextSequence = [...prev, randomPad()];
        updateLevel(nextSequence.length);
        return nextSequence;
      });
      setStatus("showing");
      setMessage("Level up! Watch the new pattern.");
      setPlayerIndex(0);
    }, 700);
  }, [scheduleTimeout, updateLevel]);

  const handlePadPress = async (padIndex: number) => {
    if (status !== "input") {
      return;
    }
    flashPad(padIndex, 320);

    const expected = sequence[playerIndex];
    if (padIndex !== expected) {
      clearScheduled();
      setStatus("lost");
      setMessage("Missed it! Tap Start to try again.");
      setSequence([]);
      updateLevel(0);
      setPlayerIndex(0);
      return;
    }

    const nextIndex = playerIndex + 1;
    setPlayerIndex(nextIndex);

    if (nextIndex >= sequence.length) {
      if (sequence.length >= WIN_LEVEL) {
        clearScheduled();
        setStatus("won");
        setMessage("Flawless memory! You conquered all 20 levels.");
        return;
      }
      setStatus("buffer");
      setMessage("Great! Get ready for the next sequence.");
      queueNextLevel();
      return;
    }

    setMessage("Nice! Keep going.");
  };

  const controls = useMemo(
    () => ({
      isRunning:
        status === "input" || status === "showing" || status === "buffer",
      canStart: status === "idle" || status === "lost" || status === "won",
    }),
    [status]
  );

  const startLabel = useMemo(() => {
    if (status === "idle") {
      return "Start";
    }
    if (status === "lost") {
      return "Try Again";
    }
    if (status === "won") {
      return "Play Again";
    }
    return "Restart";
  }, [status]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-100">
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-8 px-6 py-12 sm:max-w-xl">
        <header className="flex w-full flex-col items-center gap-3 text-center">
          <span className="rounded-full bg-slate-800/80 px-3 py-1 text-xs uppercase tracking-[0.3em] text-slate-300">
            Memory Challenge
          </span>
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Simon Pulse
          </h1>
          <p className="text-sm text-slate-300">
            Repeat the light sequence to climb all {WIN_LEVEL} levels. Built for
            quick mobile play.
          </p>
        </header>

        <section className="w-full rounded-3xl border border-white/5 bg-slate-900/40 p-6 shadow-[0_0_50px_-20px_rgba(56,189,248,0.6)] backdrop-blur">
          <div className="mb-6 flex items-center justify-between text-sm text-slate-300">
            <div className="flex flex-col">
              <span className="text-xs uppercase tracking-widest text-slate-500">
                Level
              </span>
              <span className="text-2xl font-semibold text-white">
                {level.toString().padStart(2, "0")}
              </span>
            </div>
            <div className="flex flex-col items-center">
              <span className="text-xs uppercase tracking-widest text-slate-500">
                Status
              </span>
              <span className="text-sm font-medium text-cyan-300">
                {status === "idle" && "Ready"}
                {status === "showing" && "Memorize"}
                {status === "input" && "Your Turn"}
                {status === "buffer" && "Level Up"}
                {status === "lost" && "Missed"}
                {status === "won" && "Champion"}
              </span>
            </div>
            <div className="flex flex-col text-right">
              <span className="text-xs uppercase tracking-widest text-slate-500">
                Best
              </span>
              <span className="text-2xl font-semibold text-white">
                {highScore.toString().padStart(2, "0")}
              </span>
            </div>
          </div>

          <div className="mb-5 aspect-square w-full max-w-sm self-center">
            <div
              className={`grid h-full w-full grid-cols-2 gap-4 rounded-[2.5rem] bg-slate-950/70 p-4 shadow-inner transition-opacity ${
                status === "showing" ? "opacity-100" : "opacity-100"
              }`}
            >
              {PAD_CONFIG.map((pad) => {
                const isActive = activePad === pad.id;
                return (
                  <button
                    key={pad.id}
                    type="button"
                    onClick={() => handlePadPress(pad.id)}
                    aria-label={pad.label}
                    className={`relative flex items-center justify-center rounded-[2rem] border border-white/10 bg-gradient-to-br ${pad.baseColor} text-sm font-medium uppercase tracking-widest text-white shadow-[0_20px_40px_-24px_rgba(14,116,144,0.8)] transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 active:scale-[0.98] ${
                      isActive
                        ? `scale-[1.02] shadow-[0_0_30px_-10px_rgba(162,231,255,0.9)] ${pad.glow}`
                        : "shadow-slate-900/30"
                    } ${status !== "input" ? "cursor-not-allowed opacity-80" : ""}`}
                    disabled={status !== "input"}
                  >
                    <span className="pointer-events-none text-[0.65rem] tracking-[0.4em] opacity-80">
                      {pad.label}
                    </span>
                    <span
                      className={`absolute inset-2 rounded-[1.9rem] border border-white/10 transition-opacity ${
                        isActive ? "opacity-100" : "opacity-60"
                      }`}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          <p className="mb-6 text-center text-sm text-slate-300">{message}</p>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={handleStart}
              className={`inline-flex items-center justify-center rounded-full px-6 py-3 text-sm font-semibold uppercase tracking-[0.3em] transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 ${
                controls.isRunning
                  ? "bg-slate-800 text-slate-400 hover:bg-slate-700"
                  : "bg-cyan-400 text-slate-950 shadow-[0_15px_35px_-15px_rgba(34,211,238,0.8)] hover:bg-cyan-300"
              }`}
            >
              {startLabel}
            </button>
            <button
              type="button"
              onClick={() => setSoundEnabled((prev) => !prev)}
              className="inline-flex items-center justify-center rounded-full border border-white/10 bg-slate-800/60 px-5 py-3 text-xs font-semibold uppercase tracking-[0.3em] text-slate-200 transition hover:bg-slate-700/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300"
            >
              {soundEnabled ? "Sound On" : "Sound Off"}
            </button>
          </div>
        </section>

        <footer className="text-center text-xs text-slate-500">
          Tip: For the best experience, turn your volume on and play in
          full-screen mode.
        </footer>
      </div>
    </div>
  );
}
