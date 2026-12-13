import { when } from "@/lib/time";

const BEFORE = 140;
const AFTER = 90;

/** The last few words of `text`, cut at a word boundary. */
function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  const space = cut.search(/\s/u);
  return `…${space > 0 && space < 40 ? cut.slice(space + 1) : cut}`;
}

/** The first few words of `text`, cut at a word boundary. */
function head(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${space > 40 ? cut.slice(0, space) : cut}…`;
}

/**
 * Where a paused session stopped: the end of what is already in the document,
 * a marker, and the text that resume continues with.
 */
export function PausePoint({ written, remaining, percent, wordsWritten, wordsTotal, pausedAt }: {
  written: string;
  remaining: string;
  percent: number;
  wordsWritten: number;
  wordsTotal: number;
  pausedAt: string | null;
}) {
  const before = tail(written.replace(/\s+$/u, " "), BEFORE);
  const after = head(remaining.replace(/^\s+/u, ""), AFTER);
  return (
    <section className="pause-point" aria-labelledby="pause-point-title">
      <h3 id="pause-point-title" className="pause-point-title">
        Paused at {percent}%
        <span className="muted"> · {wordsWritten.toLocaleString()} of {wordsTotal.toLocaleString()} words{pausedAt ? ` · since ${when(pausedAt, true)}` : ""}</span>
      </h3>
      <p className="pause-point-text">
        {before
          ? <span className="pause-point-done">{before}</span>
          : <span className="muted">Nothing has been entered yet.</span>}
        <mark className="pause-point-mark"><span className="sr-only">Paused here. </span></mark>
        {after && <span className="pause-point-next" aria-label={`Resume continues with: ${after}`}>{after}</span>}
      </p>
      <p className="hint">Resume continues from the marker, with the same spacing as before. Nothing already entered is typed again.</p>
    </section>
  );
}
