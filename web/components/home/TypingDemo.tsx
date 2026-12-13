"use client";

import { useEffect, useRef } from "react";

/*
 * The homepage typing demo: a front-end simulation only. It never creates a
 * session. Ported from the approved Editorial v2 prototype; one requestAnimationFrame
 * clock drives the text, caret and progress bar so they pause together.
 */

type Variant = [correct: string, attempt: string, method?: "insert" | "replace"];
interface Sample { title: string; text: string; edits: Variant[][] }

// Each group lists possible slips in one part of a sample. The first pass uses
// the first example; later passes pick a different one per group.
const DOCS: Sample[] = [
  {
    title: "The first ferry",
    text: "Before sunrise, the harbor belongs to the gulls. They line the rail, facing the wind.\nAt six, the first ferry slips past the breakwater.",
    edits: [
      [["sunrise", "sunrsie"], ["Before", "Befroe"], ["sunrise", "sunrr"]],
      [["harbor", "harobr"], ["belongs", "belogns"], ["gulls", "gullss"]],
      [["line", "lien"], ["They", "Thye"], ["rail", "raik"]],
      [["facing", "facng", "insert"], ["wind", "wnd", "insert"], ["facing", "fcing", "insert"]],
      [["ferry", "boat", "replace"], ["slips", "moves", "replace"], ["first", "early", "replace"]],
      [["breakwater", "breakwaetr"], ["past", "pasr"], ["breakwater", "breakww"]],
    ],
  },
  {
    title: "Along the footpath",
    text: "Where the path meets the river, someone has left a blue chair. It faces the water.\nAt noon, the shade just reaches its seat.",
    edits: [
      [["path", "paht"], ["meets", "meest"], ["Where", "Whree"]],
      [["river", "rivrr"], ["someone", "someoen"], ["someone", "somwe"]],
      [["blue", "bleu"], ["left", "lefy"], ["chair", "chiar"]],
      [["faces", "fces", "insert"], ["water", "wter", "insert"], ["water", "watr", "insert"]],
      [["shade", "shadow", "replace"], ["noon", "midday", "replace"], ["reaches", "covers", "replace"]],
      [["seat", "saet"], ["seat", "sear"], ["its", "itss"]],
    ],
  },
];

const ICON = { width: 19, height: 19, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeLinecap: "round", strokeLinejoin: "round", strokeWidth: 1.7, "aria-hidden": true } as const;
const DocIcon = () => <svg className="hw-icon doc" {...ICON}><path d="M4.5 4.25A2.25 2.25 0 0 1 6.75 2h7.1l5.65 5.65v12.1A2.25 2.25 0 0 1 17.25 22H6.75a2.25 2.25 0 0 1-2.25-2.25Z" /><path d="M13.5 2.5V8h5.55M8.5 12h7m-7 4.25h5" /></svg>;
const Down = () => <svg className="hw-icon down" {...ICON} width={17} height={17}><path d="m6 9 6 6 6-6" /></svg>;

export function TypingDemo() {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const demo = root.current;
    if (!demo) return;
    const $ = <T extends Element>(s: string) => demo.querySelector<T>(s)!;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const pause = $<HTMLButtonElement>(".pause-ctrl");
    const docSelect = $<HTMLSelectElement>("select[name=document]");
    const duration = $<HTMLSelectElement>("select[name=duration]");
    const rhythm = $<HTMLSelectElement>("select[name=rhythm]");
    const typed = $<HTMLElement>(".typed");
    const lines = [...typed.querySelectorAll("p")];
    const reserve = [...$(".measure").querySelectorAll("p")];
    const progress = $<HTMLElement>(".session-track");
    const fill = $<HTMLElement>(".session-fill");
    const percent = $<HTMLElement>(".percent");
    const session = $<HTMLElement>(".session");
    const settings = $<HTMLElement>(".hw-settings");
    // A shorter duration compresses the preview, with time to notice corrections.
    const pace = [0.68, 1, 1.28];
    const between = (a: number, b: number) => a + Math.random() * (b - a);
    const drafting = () => rhythm.value === "drafting";
    const steady = () => rhythm.value === "steady";
    const caret = document.createElement("span");
    caret.className = "type-caret";
    const selection = document.createElement("span");
    selection.className = "revision";

    type Edit = { typed: string; intended: string; method: string };
    type Action = { extra?: string; offset?: number; selected?: boolean; commit?: number; delay: number };
    let sample = DOCS[0];
    let plan = new Map<number, Edit>();
    let previous: number[] = [];
    let position = 0, pending: Action[] = [], burst = 1, burstLeft = 0, fastKeys = 0;
    let paused = false, visible = true, frame = 0, lastTime: number | null = null;
    let wait = 0, idle = 0, ink = 0, shown = -1, endTime = 0;
    let lastBlink = 1, lastOpacity = 1;

    function buildPlan() {
      const entries = new Map<number, Edit>();
      sample.edits.forEach((variants, i) => {
        const last = previous[i];
        const n = last === undefined ? 0 : (last + 1 + Math.floor(Math.random() * (variants.length - 1))) % variants.length;
        previous[i] = n;
        const [correct, attempt, method = "backspace"] = variants[n];
        // Match a whole word, even if it also occurs inside another word.
        const match = new RegExp(`\\b${correct}\\b`).exec(sample.text);
        if (!match) return;
        let common = 0;
        if (method !== "replace") while (common < correct.length && correct[common] === attempt[common]) common++;
        entries.set(match.index + common, { typed: attempt.slice(common), intended: correct.slice(common), method });
      });
      return entries;
    }

    function showProgress(ratio: number) {
      ink = Math.min(1, Math.max(0, ratio));
      fill.style.transform = `scaleX(${ink.toFixed(5)})`;
      const value = ink === 1 ? 100 : Math.min(99, Math.round(100 * ink));
      if (value !== shown) {
        percent.textContent = `${value}%`;
        progress.setAttribute("aria-valuenow", String(value));
        shown = value;
      }
    }

    function blink(opacity: number) {
      const a = Math.round(opacity * 100) / 100;
      if (a === lastBlink) return;
      lastBlink = a;
      typed.style.setProperty("--blink", String(a));
    }

    function inkOpacity(value: number) {
      if (lastOpacity === value) return;
      lastOpacity = value;
      typed.style.opacity = session.style.opacity = String(value);
    }

    // The real copy stays separate from tentative keystrokes. The caret is a
    // zero-layout marker, so it can sit between letters during an insertion.
    function draw(extra = "", offset = extra.length, selected = false) {
      idle = 0;
      blink(1);
      const parts = sample.text.slice(0, position).split("\n");
      const active = parts.length - 1;
      lines.forEach((line, i) => {
        line.hidden = i > active;
        if (i !== active || reduced.matches) {
          const text = parts[i] || "";
          if (line.textContent !== text || line.childElementCount) line.textContent = text;
        } else if (selected) {
          selection.textContent = extra;
          line.replaceChildren(parts[i], selection);
        } else {
          line.replaceChildren(parts[i] + extra.slice(0, offset), caret, extra.slice(offset));
        }
      });
    }

    function syncControls() {
      for (const field of demo!.querySelectorAll(".hw-field")) {
        const select = field.querySelector("select")!;
        field.querySelector(".readout")!.textContent = select.selectedOptions[0].textContent!.split(" · ")[0];
      }
    }

    function setRunState() {
      const state = reduced.matches ? "static" : paused ? "paused" : "playing";
      demo!.dataset.state = state;
      pause.disabled = reduced.matches;
      pause.querySelector("span")!.textContent = reduced.matches ? "Static demo" : paused ? "Resume demo" : "Pause demo";
    }

    function begin(at: number) {
      plan = buildPlan();
      pending = [];
      position = at;
      burstLeft = fastKeys = endTime = 0;
      inkOpacity(1);
      showProgress(position / sample.text.length);
      draw();
      wait = at ? 590 : 340;
    }

    function loadSample() {
      const id = docSelect.selectedIndex;
      sample = DOCS[id];
      previous = [];
      const [filename, app] = docSelect.selectedOptions[0].textContent!.split(" · ");
      demo!.dataset.app = String(id);
      $(".filename").textContent = filename;
      $(".platform span").textContent = app;
      $(".doctitle").textContent = sample.title;
      $(".sample-text").textContent = sample.text.replace("\n", " ");
      sample.text.split("\n").forEach((t, i) => { reserve[i].textContent = t; });
      begin(reduced.matches ? sample.text.length : Math.round(sample.text.length * 0.35));
      setRunState();
      schedule();
    }

    function keyDelay(letter: string) {
      if (steady()) return 109;
      if (letter === "\n") { burstLeft = 0; return between(300, 500); }
      if (letter === ".") { burstLeft = 0; return between(490, 815); }
      if (letter === ",") return between(230, 400);
      if (letter === " ") return between(88, 175);
      if (fastKeys > 0) { fastKeys--; return between(54, 86); }
      if (burstLeft <= 0) { burstLeft = Math.floor(between(4, 10)); burst = between(0.78, 1.17); }
      burstLeft--;
      const rehit = letter === sample.text[position - 2];
      const shift = /[A-Z]/.test(letter);
      return (rehit ? between(53, 79) : between(76, 122)) * burst + (shift ? 47 : 0);
    }

    // Queue each physical edit, including the hesitation before a correction.
    // Temporary letters never advance the session bar.
    function prepareCorrection({ typed: word, intended, method }: Edit) {
      for (let n = 1; n <= word.length; n++) {
        const hesitation = method === "replace" ? between(500, 680) : between(370, 530);
        pending.push({ extra: word.slice(0, n), delay: n === word.length ? hesitation : between(55, 105) });
      }
      if (method === "insert") {
        // Move left to the missing letter, enter it, then carry on from the word end.
        for (let at = word.length - 1; at >= 0; at--) pending.push({ extra: word, offset: at, delay: at === 0 ? 178 : 86 });
        pending.push({ extra: intended, offset: 1, delay: 195 });
        pending.push({ commit: intended.length, delay: 125 });
      } else if (method === "replace") {
        // A word-level false start is selected, then replaced by the next key.
        pending.push({ extra: word, selected: true, delay: between(285, 410) });
      } else {
        for (let n = word.length - 1; n >= 0; n--) pending.push({ extra: word.slice(0, n), delay: n ? between(61, 96) : between(145, 220) });
      }
      fastKeys = Math.min(4, intended.length + 1);
    }

    function nextKey() {
      const edit = plan.get(position);
      if (!pending.length && drafting() && edit) {
        plan.delete(position);
        prepareCorrection(edit);
      }
      const factor = pace[duration.selectedIndex];
      if (pending.length) {
        const action = pending.shift()!;
        if (action.commit) position += action.commit;
        draw(action.extra, action.offset, action.selected);
        wait = action.delay * (action.delay > 250 ? Math.sqrt(factor) : factor);
        return;
      }
      const letter = sample.text[position++];
      draw();
      wait = keyDelay(letter) * factor;
    }

    // The sample rests at 100% before the ink clears and a fresh pass begins.
    function tick(now: number) {
      frame = 0;
      if (!canPlay()) return;
      const dt = lastTime === null ? 0 : Math.max(0, Math.min(85, now - lastTime));
      lastTime = now;
      idle += dt;
      if (position === sample.text.length) {
        endTime += dt;
        if (endTime > 2120) begin(0);
        else if (endTime > 1900) {
          const t = (endTime - 1900) / 220;
          inkOpacity(1 - t * t * (3 - 2 * t));
        }
      } else {
        wait -= dt;
        if (wait <= 0) nextKey();
      }
      const target = position / sample.text.length;
      if (ink < target) {
        const gap = target - ink;
        showProgress(gap < 0.00023 ? target : ink + gap * (1 - Math.exp(-dt / 80)));
      }
      // Like an editor caret, it stays solid while keys arrive.
      const phase = idle % 1040;
      blink(phase < 470 ? 1 : phase < 540 ? (540 - phase) / 70 : phase < 970 ? 0 : (phase - 970) / 70);
      frame = requestAnimationFrame(tick);
    }

    const canPlay = () => !paused && !reduced.matches && !document.hidden && visible;

    function schedule() {
      if (frame) cancelAnimationFrame(frame);
      lastTime = null;
      frame = canPlay() ? requestAnimationFrame(tick) : 0;
    }

    const onPause = () => {
      if (reduced.matches) return;
      paused = !paused;
      setRunState();
      schedule();
    };
    const onChange = (event: Event) => {
      syncControls();
      if (event.target === docSelect) loadSample();
      else if (event.target === rhythm) {
        // Switching away from Drafting removes any tentative spelling.
        pending = [];
        fastKeys = 0;
        if (position < sample.text.length) { draw(); wait = 128; }
      }
    };
    pause.addEventListener("click", onPause);
    settings.addEventListener("change", onChange);
    reduced.addEventListener("change", loadSample);
    document.addEventListener("visibilitychange", schedule);
    const observer = "IntersectionObserver" in window
      ? new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; schedule(); })
      : null;
    observer?.observe(demo);
    syncControls();
    loadSample();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      pause.removeEventListener("click", onPause);
      settings.removeEventListener("change", onChange);
      reduced.removeEventListener("change", loadSample);
      document.removeEventListener("visibilitychange", schedule);
      observer?.disconnect();
    };
  }, []);

  const first = DOCS[0].text.split("\n");
  return (
    <section ref={root} className="demo" aria-label="Sped-up typing demo" data-state="static" data-app="0">
      <div className="hw-sheet">
        <div className="hw-toolbar">
          <span className="file-label"><DocIcon /><span className="filename">Harbor notes</span></span>
          <span className="platform">
            <svg className="hw-icon cloudcheck" {...ICON} width={21} height={21}><path d="M6.25 19.5A5.25 5.25 0 0 1 5 9.14a7.25 7.25 0 0 1 14 1.1 4.75 4.75 0 0 1-.5 9.26Z" /><path d="m9 12.5 2 2 4-4" /></svg>
            <svg className="hw-icon laptop" {...ICON} width={21} height={21}><rect x="4" y="4" width="16" height="12.75" rx="1.6" /><path d="M4 16.75 1.5 19.5H22.5L20 16.75" /></svg>
            <span>Google Docs</span>
          </span>
        </div>
        <div className="draft">
          <p className="doctitle" aria-hidden="true">{DOCS[0].title}</p>
          <div className="copybox">
            <div className="typed" aria-hidden="true">{first.map((t, i) => <p key={i}>{t}</p>)}</div>
            <div className="measure" aria-hidden="true">{first.map((t, i) => <p key={i}>{t}</p>)}</div>
            <div className="sr sample-text">{DOCS[0].text.replace("\n", " ")}</div>
          </div>
        </div>
        <div className="pausebox">
          <div className="session">
            <div className="session-label" aria-hidden="true"><span className="percent">100%</span> complete</div>
            <div className="session-track" role="progressbar" aria-label="Typing session" aria-valuemin={0} aria-valuemax={100} aria-valuenow={100}><div className="session-fill" /></div>
          </div>
          <button className="pause-ctrl" type="button" disabled>
            <svg className="hw-icon pause" {...ICON} width={16} height={16}><g fill="currentColor" stroke="none"><rect x="5" y="3" width="5" height="18" rx="1" /><rect x="14" y="3" width="5" height="18" rx="1" /></g></svg>
            <svg className="hw-icon play" {...ICON} width={16} height={16}><path fill="currentColor" d="M6 3.5v17L20 12Z" /></svg>
            <span>Static demo</span>
          </button>
        </div>
      </div>
      <div className="hw-settings" role="group" aria-label="Demo settings">
        <label className="hw-field document">
          <span className="fldname">Document</span>
          <span className="fieldbox"><DocIcon /><span className="readout" aria-hidden="true">Harbor notes</span><Down />
            <select name="document" aria-label="Document" defaultValue="0"><option value="0">Harbor notes · Google Docs</option><option value="1">Field journal · Microsoft Word</option></select>
          </span>
        </label>
        <label className="hw-field duration">
          <span className="fldname">Duration</span>
          <span className="fieldbox">
            <svg className="hw-icon clock" {...ICON}><circle cx="12" cy="12" r="9.25" /><path d="M12 6.75v5.6l3.55 1.9" /></svg>
            <span className="readout" aria-hidden="true">45 minutes</span><Down />
            <select name="duration" aria-label="Duration" defaultValue="1"><option value="0">15 minutes</option><option value="1">45 minutes</option><option value="2">60 minutes</option></select>
          </span>
        </label>
        <label className="hw-field rhythm">
          <span className="fldname">Rhythm</span>
          <span className="fieldbox">
            <svg className="hw-icon hw-bars" {...ICON}><path d="M2 10v4m4-9v14m4-11v8m4-13v18m4-13v8m4-6v4" /></svg>
            <span className="readout" aria-hidden="true">Drafting (Pro)</span><Down />
            <select name="rhythm" aria-label="Rhythm" defaultValue="drafting"><option value="natural">Natural</option><option value="steady">Steady</option><option value="drafting">Drafting (Pro)</option></select>
          </span>
        </label>
      </div>
    </section>
  );
}
