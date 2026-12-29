/* A picture of the shot size for a shot without a frame: a figure cut the
   way the size cuts it, inside the real aspect ratio. */
import { memo } from "react";
import type { GuideKind } from "./sizes";

/* The figure is drawn in heads, the unit shot sizes are taught in: the
   head is one high, the whole figure seven and a half. */
const BODY = "M-.15 .88V1.14C-.2 1.36-.94 1.3-1 1.78L-1.1 3.9H-.86L-.72 2.3-.6 3.2-.66 4-.54 7.4H-.12L0 4.5 .12 7.4H.54L.66 4 .6 3.2 .72 2.3 .86 3.9H1.1L1 1.78C.94 1.3 .2 1.36 .15 1.14V.88Z";

function Figure({ x, y, head, soft }: { x: number; y: number; head: number; soft?: boolean }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${head})`} className={soft ? "shots-guide__near" : "shots-guide__figure"}>
      <path d={BODY} />
      <ellipse cx="0" cy=".5" rx=".37" ry=".5" />
    </g>
  );
}

/** Heads the frame is tall, and the space above the head, for the sizes
    that only differ in how close the camera stands. */
const CUT: Partial<Record<GuideKind, { tall: number; above: number }>> = {
  WS: { tall: 9, above: 0.8 },
  MS: { tall: 4.2, above: 0.45 },
  MCU: { tall: 2.9, above: 0.35 },
  CU: { tall: 1.85, above: 0.2 },
};

function drawing(kind: GuideKind, w: number) {
  const cut = CUT[kind];
  if (cut) {
    const head = 100 / cut.tall;
    return <Figure x={w / 2} y={cut.above * head} head={head} />;
  }
  switch (kind) {
    case "EWS":
      return (
        <>
          <path d={`M0 72H${w}`} className="shots-guide__line" />
          <path d={`M0 72L${w * 0.2} 58 ${w * 0.36} 68 ${w * 0.62} 50 ${w} 72Z`} className="shots-guide__near" />
          <Figure x={w * 0.36} y={63} head={2.6} />
        </>
      );
    case "ECU": {
      // A tall frame has room for one eye, a wide one for both.
      const both = w > 90;
      const head = w / (both ? 0.62 : 0.24);
      return (
        <>
          <path d={`M0 0H${w}V100H0Z`} className="shots-guide__figure" />
          {(both ? [-0.165, 0.165] : [0]).map((x) => (
            <g key={x} transform={`translate(${w / 2 + x * head} 54) scale(${head})`} className="shots-guide__face">
              <path d="M-.085 0Q0-.065 .085 0 0 .055-.085 0Z" />
              <circle r=".027" className="shots-guide__pupil" />
              <path d="M-.1-.08Q0-.135 .1-.08" />
            </g>
          ))}
        </>
      );
    }
    case "OTS": {
      const x = w * 0.1;
      return (
        <>
          <Figure x={w * 0.66} y={18} head={30} />
          <g className="shots-guide__near">
            <ellipse cx={x} cy="50" rx="20" ry="27" />
            <path d={`M0 66 ${x + 12} 73Q${x + 32} 80 ${x + 36} 100H0Z`} />
          </g>
        </>
      );
    }
    case "POV":
      return (
        <>
          <path d={`M0 100L${w / 2} 46 ${w} 100M${w * 0.3} 100L${w / 2} 46 ${w * 0.7} 100M0 46H${w}`} className="shots-guide__line" />
          <Figure x={w / 2} y={40} head={4.4} />
        </>
      );
    default: {
      const side = Math.min(w, 100) * 0.42;
      return (
        <g transform={`translate(${w / 2} 50) rotate(-12)`}>
          <rect x={-side * 0.36} y={-side * 0.7} width={side * 0.72} height={side * 1.4} rx={side * 0.1} className="shots-guide__figure" />
          <rect x={-side * 0.28} y={-side * 0.56} width={side * 0.56} height={side * 1.06} rx={side * 0.03} className="shots-guide__screen" />
        </g>
      );
    }
  }
}

export const FramingGuide = memo(function FramingGuide({ kind, ratio }: { kind: GuideKind | null; ratio: number }) {
  const w = ratio * 100;
  return (
    <svg className="shots-guide" viewBox={`0 0 ${w} 100`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {kind && drawing(kind, w)}
      <path d={`M${w / 3} 0V100M${(w * 2) / 3} 0V100M0 33.33H${w}M0 66.67H${w}`} className="shots-guide__thirds" />
    </svg>
  );
});
