"use client";

import Link from "next/link";
import { motion, useReducedMotion, type HTMLMotionProps } from "framer-motion";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

const MotionLink = motion.create(Link);
const press = { scale: 0.95, transition: { type: "spring" as const, duration: 0.12, bounce: 0 } };

export function PressButton(props: HTMLMotionProps<"button">) {
  const reduce = useReducedMotion();
  return <motion.button {...props} data-press="" whileTap={reduce || props.disabled ? undefined : press} />;
}

export function PressLink(props: ComponentProps<typeof MotionLink>) {
  const reduce = useReducedMotion();
  return <MotionLink {...props} data-press="" whileTap={reduce ? undefined : press} />;
}

export function PressAnchor(props: HTMLMotionProps<"a">) {
  const reduce = useReducedMotion();
  return <motion.a {...props} data-press="" whileTap={reduce ? undefined : press} />;
}

export function EmailTick({ email, allowed = true }: { email: string; allowed?: boolean }) {
  return <span className="email-tick" role="status"><DebouncedTick key={email} email={email} allowed={allowed} /></span>;
}

function DebouncedTick({ email, allowed }: { email: string; allowed: boolean }) {
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    if (!allowed || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
    const timer = window.setTimeout(() => setConfirmed(true), 300);
    return () => window.clearTimeout(timer);
  }, [email, allowed]);
  return allowed && confirmed ? "✓ Looks good" : null;
}

// Server-render the final content for static export, keyboard navigation and search.
export function Reveal({ children, className, index = 0 }: { children: ReactNode; className?: string; index?: number }) {
  const reduce = useReducedMotion();
  return <motion.div className={className} initial={false}
    whileInView={reduce ? undefined : { opacity: [0, 1], y: [20, 0] }}
    viewport={{ once: true, amount: "some" }}
    transition={{ duration: 0.24, delay: index * 0.1, ease: "easeOut" }}>{children}</motion.div>;
}

/** Announce only the actual count. Subsequent changes use the current value immediately. */
export function CountUp({ value }: { value: number }) {
  const node = useRef<HTMLSpanElement>(null);
  const seen = useRef(false);
  const reduce = useReducedMotion();
  useEffect(() => {
    const el = node.current;
    if (!el) return;
    el.textContent = String(value);
    if (reduce || seen.current || value <= 0 || !("IntersectionObserver" in window)) return;
    let frame = 0;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      seen.current = true;
      observer.disconnect();
      const start = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, Math.max(0, (now - start) / 240));
        el.textContent = String(Math.round(value * progress));
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      tick(start);
    });
    observer.observe(el);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [reduce, value]);
  return <span className="count-up"><span className="sr-only">{value}</span><span ref={node} aria-hidden="true">{value}</span></span>;
}
