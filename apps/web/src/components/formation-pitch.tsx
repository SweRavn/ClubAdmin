// SPDX-License-Identifier: AGPL-3.0-only
"use client";
// The pitch in the formation editor (P3.22): drag a position with the mouse
// or a finger, or select it and use the arrow keys (with Shift ten steps).
// It writes the form's number fields, and follows them: they are the form,
// also without JavaScript.

import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";

/** As packages/shared's PitchShape; the drawing comes from the server. */
type Shape =
  | { type: "line"; x1: number; y1: number; x2: number; y2: number; thick?: boolean }
  | { type: "circle"; cx: number; cy: number; r: number }
  | { type: "rect"; x: number; y: number; width: number; height: number; rx?: number }
  | { type: "path"; d: string };

export function PitchLines({ shapes }: { shapes: readonly Shape[] }) {
  return shapes.map((shape, i) => {
    const line = { className: "fill-none stroke-muted", strokeWidth: 0.5 };
    switch (shape.type) {
      case "line":
        return (
          <line
            key={i}
            x1={shape.x1}
            y1={shape.y1}
            x2={shape.x2}
            y2={shape.y2}
            {...line}
            strokeWidth={shape.thick ? 1.6 : 0.5}
          />
        );
      case "circle":
        return <circle key={i} cx={shape.cx} cy={shape.cy} r={shape.r} {...line} />;
      case "rect":
        return (
          <rect
            key={i}
            x={shape.x}
            y={shape.y}
            width={shape.width}
            height={shape.height}
            rx={shape.rx}
            {...line}
          />
        );
      case "path":
        return <path key={i} d={shape.d} {...line} />;
    }
  });
}

interface Mark {
  label: string;
  name: string;
  x: number;
  y: number;
}

const clamp = (value: number) => Math.round(Math.min(100, Math.max(0, value)));

export function FormationPitch({
  height,
  shapes,
  initial,
  markerText,
  title,
}: {
  height: number;
  shapes: readonly Shape[];
  initial: readonly Mark[];
  /** Contains {name}, {x} and {y}. */
  markerText: string;
  title: string;
}) {
  const svg = useRef<SVGSVGElement | null>(null);
  const [marks, setMarks] = useState<readonly Mark[]>(initial);
  const [held, setHeld] = useState<number | null>(null);

  const field = (i: number, name: string) =>
    svg.current?.closest("form")?.elements.namedItem(`p${i}-${name}`) as HTMLInputElement | null;

  useEffect(() => {
    const form = svg.current?.closest("form");
    if (!form) return;
    const read = () => {
      const value = (i: number, name: string) =>
        (form.elements.namedItem(`p${i}-${name}`) as HTMLInputElement | null)?.value;
      setMarks((old) =>
        old.map((m, i) => ({
          label: value(i, "label") ?? m.label,
          name: value(i, "name") ?? m.name,
          x: clamp(Number(value(i, "x") ?? m.x) || 0),
          y: clamp(Number(value(i, "y") ?? m.y) || 0),
        })),
      );
    };
    read();
    form.addEventListener("input", read);
    return () => form.removeEventListener("input", read);
  }, []);

  const move = (i: number, x: number, y: number) => {
    for (const [name, value] of [
      ["x", x],
      ["y", y],
    ] as const) {
      const input = field(i, name);
      if (input) input.value = String(clamp(value));
    }
    // The form's guard and this drawing hear it as if it was typed.
    field(i, "x")?.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const drag = (event: PointerEvent<SVGGElement>, i: number) => {
    if (held !== i || !svg.current) return;
    const box = svg.current.getBoundingClientRect();
    move(
      i,
      ((event.clientX - box.left) / box.width) * 100,
      ((event.clientY - box.top) / box.height) * 100,
    );
  };
  const key = (event: KeyboardEvent<SVGGElement>, i: number) => {
    const step = event.shiftKey ? 10 : 1;
    const by = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[event.key];
    const mark = marks[i];
    if (!by || !mark) return;
    event.preventDefault();
    move(i, mark.x + by[0]!, mark.y + by[1]!);
  };

  return (
    <svg
      ref={svg}
      viewBox={`0 0 100 ${height}`}
      role="group"
      aria-label={title}
      className="w-full max-w-md touch-none select-none rounded-lg bg-accent-soft"
      data-testid="formation-pitch"
    >
      <PitchLines shapes={shapes} />
      {marks.map((m, i) => (
        <g
          key={i}
          tabIndex={0}
          role="button"
          aria-label={markerText
            .replace("{name}", m.name || m.label)
            .replace("{x}", String(m.x))
            .replace("{y}", String(m.y))}
          transform={`translate(${m.x} ${(m.y * height) / 100})`}
          className="cursor-grab"
          data-testid={`formation-mark-${i}`}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setHeld(i);
          }}
          onPointerMove={(e) => drag(e, i)}
          onPointerUp={() => setHeld(null)}
          onPointerCancel={() => setHeld(null)}
          onKeyDown={(e) => key(e, i)}
        >
          <circle r={6} strokeWidth={held === i ? 1.2 : 0.4} className="fill-accent stroke-fg" />
          <text
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={4.2}
            className="pointer-events-none fill-accent-fg font-semibold"
          >
            {m.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
