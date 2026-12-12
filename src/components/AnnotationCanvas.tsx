import React, { useCallback, useEffect, useRef } from 'react';
import type { AnnotationPoint, AnnotationStroke, AnnotationTool } from '../types/biology';

interface AnnotationCanvasProps {
  strokes: AnnotationStroke[];
  tool: AnnotationTool;
  color: string;
  strokeSize: number;
  onChangeStrokes: (next: AnnotationStroke[]) => void;
}

function distSq(a: AnnotationPoint, b: AnnotationPoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function pointToSegmentDist(
  p: AnnotationPoint,
  a: AnnotationPoint,
  b: AnnotationPoint
): number {
  const l2 = distSq(a, b);
  if (l2 === 0) return Math.sqrt(distSq(p, a));
  let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2;
  t = Math.max(0, Math.min(1, t));
  const proj = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
  return Math.sqrt(distSq(p, proj));
}

export const AnnotationCanvas: React.FC<AnnotationCanvasProps> = ({
  strokes,
  tool,
  color,
  strokeSize,
  onChangeStrokes,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeStrokeRef = useRef<AnnotationStroke | null>(null);
  const isDrawingRef = useRef(false);
  const isErasingRef = useRef(false);
  const strokesRef = useRef(strokes);
  strokesRef.current = strokes;

  const drawAll = useCallback((extraStroke?: AnnotationStroke | null) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const dpr = window.devicePixelRatio || 1;
    const cssW = w / dpr;
    const scaleFactor = cssW / 1000; // normalize stroke size relative to 1000px base

    const all = extraStroke ? [...strokesRef.current, extraStroke] : strokesRef.current;

    for (const s of all) {
      if (s.points.length === 0) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      ctx.globalAlpha = s.tool === 'highlighter' ? 0.32 : 0.95;
      const pxWidth = Math.max(1.5, s.size * scaleFactor * dpr);
      ctx.lineWidth = pxWidth;

      if (s.points.length === 1) {
        const pt = s.points[0];
        ctx.beginPath();
        ctx.arc(pt.x * w, pt.y * h, pxWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        const p0 = s.points[0];
        ctx.moveTo(p0.x * w, p0.y * h);

        for (let i = 1; i < s.points.length - 1; i++) {
          const curr = s.points[i];
          const next = s.points[i + 1];
          const midX = ((curr.x + next.x) / 2) * w;
          const midY = ((curr.y + next.y) / 2) * h;
          ctx.quadraticCurveTo(curr.x * w, curr.y * h, midX, midY);
        }
        const last = s.points[s.points.length - 1];
        ctx.lineTo(last.x * w, last.y * h);
        ctx.stroke();
      }
      ctx.restore();
    }
  }, []);

  // Resize canvas to match container with crisp DPR
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const parent = canvas.parentElement;
    if (!parent) return;

    const syncSize = () => {
      const rect = parent.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.max(1, Math.round(rect.width * dpr));
      const targetH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      drawAll(activeStrokeRef.current);
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(parent);
    return () => ro.disconnect();
  }, [drawAll]);

  useEffect(() => {
    drawAll(activeStrokeRef.current);
  }, [strokes, drawAll]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLCanvasElement>): AnnotationPoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const eraseNear = (pt: AnnotationPoint) => {
    const threshold = 0.022;
    const current = strokesRef.current;
    const remaining = current.filter((stroke) => {
      for (let i = 0; i < stroke.points.length; i++) {
        if (i === 0) {
          if (Math.sqrt(distSq(pt, stroke.points[0])) < threshold) return false;
        } else {
          if (pointToSegmentDist(pt, stroke.points[i - 1], stroke.points[i]) < threshold) {
            return false;
          }
        }
      }
      return true;
    });
    if (remaining.length !== current.length) {
      onChangeStrokes(remaining);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'pan' || tool === 'text') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

    const pt = getNormalizedPoint(e);

    if (tool === 'eraser') {
      isErasingRef.current = true;
      eraseNear(pt);
      return;
    }

    isDrawingRef.current = true;
    const effectiveSize = tool === 'highlighter' ? Math.max(16, strokeSize * 3.5) : strokeSize;
    activeStrokeRef.current = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      tool: tool === 'highlighter' ? 'highlighter' : 'pen',
      color,
      size: effectiveSize,
      points: [pt],
    };
    drawAll(activeStrokeRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (tool === 'pan' || tool === 'text') return;
    if (isErasingRef.current) {
      eraseNear(getNormalizedPoint(e));
      return;
    }
    if (!isDrawingRef.current || !activeStrokeRef.current) return;

    const pt = getNormalizedPoint(e);
    const pts = activeStrokeRef.current.points;
    const last = pts[pts.length - 1];
    if (last && distSq(last, pt) < 0.000008) return; // skip ultra-tiny jitter

    pts.push(pt);
    drawAll(activeStrokeRef.current);
  };

  const finishStroke = () => {
    if (isErasingRef.current) {
      isErasingRef.current = false;
      return;
    }
    if (!isDrawingRef.current || !activeStrokeRef.current) return;
    isDrawingRef.current = false;
    const completed = activeStrokeRef.current;
    activeStrokeRef.current = null;
    onChangeStrokes([...strokesRef.current, completed]);
  };

  if (tool === 'pan' || tool === 'text') {
    return (
      <canvas
        ref={canvasRef}
        className="w-full h-full pointer-events-none select-none"
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishStroke}
      onPointerCancel={finishStroke}
      style={{ touchAction: 'none' }}
      className={`w-full h-full select-none ${
        tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair'
      }`}
    />
  );
};
