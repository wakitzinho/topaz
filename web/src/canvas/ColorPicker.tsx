import { useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { ChevronDown } from 'lucide-react';
import { hexToHsv, hsvToHex } from '../lib/settings';
import { CANVAS_COLOR_PRESETS, resolveCanvasColor } from './colors';

export interface ColorPickerProps {
  value: string | undefined;
  /** Live update while dragging / clicking (does not save). */
  onChange: (value: string | undefined) => void;
  /** Commit the current value (single save per interaction). */
  onCommit: () => void;
}

const CUSTOM_FALLBACK = '#cf9a3d';

export function ColorPicker({ value, onChange, onCommit }: ColorPickerProps) {
  const [customOpen, setCustomOpen] = useState(false);
  const draggingRef = useRef<null | 'sv' | 'hue'>(null);
  const currentHex = resolveCanvasColor(value) ?? CUSTOM_FALLBACK;
  const hsv = hexToHsv(currentHex);
  const isNone = value === undefined || value === '';
  const isCustom = Boolean(value && value.startsWith('#'));
  const activePreset = CANVAS_COLOR_PRESETS.find((preset) => preset.key === value)?.key ?? null;

  function handleSvPointer(event: ReactPointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const s = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const v = 1 - Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    onChange(hsvToHex({ h: hsv.h, s, v }));
  }

  function handleHuePointer(event: ReactPointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    onChange(hsvToHex({ h: x * 360, s: hsv.s, v: hsv.v }));
  }

  function startDrag(kind: 'sv' | 'hue', event: ReactPointerEvent<HTMLDivElement>) {
    event.stopPropagation();
    event.preventDefault();
    draggingRef.current = kind;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    if (kind === 'sv') handleSvPointer(event);
    else handleHuePointer(event);
  }

  function moveDrag(kind: 'sv' | 'hue', event: ReactPointerEvent<HTMLDivElement>) {
    if (draggingRef.current !== kind) return;
    if (kind === 'sv') handleSvPointer(event);
    else handleHuePointer(event);
  }

  function endDrag(kind: 'sv' | 'hue', event: ReactPointerEvent<HTMLDivElement>) {
    if (draggingRef.current !== kind) return;
    draggingRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    onCommit();
  }

  const onSvKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const ds = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dv = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
    if (ds === 0 && dv === 0) return;
    event.preventDefault();
    event.stopPropagation();
    onChange(
      hsvToHex({
        h: hsv.h,
        s: Math.min(1, Math.max(0, hsv.s + ds)),
        v: Math.min(1, Math.max(0, hsv.v + dv)),
      }),
    );
    onCommit();
  };

  const onHueKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 2;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const h = hsv.h + (event.key === 'ArrowRight' ? step : -step);
    onChange(hsvToHex({ ...hsv, h: ((h % 360) + 360) % 360 }));
    onCommit();
  };

  return (
    <div className="topaz-canvas-color-picker">
      <div className="topaz-canvas-swatches" role="group" aria-label="card colors">
        <button
          type="button"
          className="topaz-canvas-swatch topaz-canvas-swatch-none"
          aria-label="no color"
          title="no color"
          aria-pressed={isNone}
          data-selected={isNone ? 'true' : 'false'}
          onClick={() => {
            onChange(undefined);
            onCommit();
          }}
        />
        {CANVAS_COLOR_PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            className="topaz-canvas-swatch"
            style={{ background: preset.hex }}
            aria-label={preset.label}
            title={preset.label}
            aria-pressed={activePreset === preset.key}
            data-selected={activePreset === preset.key ? 'true' : 'false'}
            onClick={() => {
              onChange(preset.key);
              onCommit();
            }}
          />
        ))}
        <button
          type="button"
          className="topaz-canvas-custom-toggle"
          aria-label="custom color"
          title="custom color"
          aria-expanded={customOpen}
          data-active={isCustom ? 'true' : 'false'}
          onClick={() => setCustomOpen((open) => !open)}
        >
          <ChevronDown
            size={14}
            aria-hidden="true"
            className={customOpen ? 'rotate-180 transition-transform duration-150' : 'transition-transform duration-150'}
          />
        </button>
      </div>

      {customOpen ? (
        <div className="mt-2.5">
          <div
            role="slider"
            tabIndex={0}
            aria-label="card color saturation and brightness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsv.s * 100)}
            className="topaz-hsv-square topaz-canvas-hsv-square"
            style={{
              background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hsvToHex({ h: hsv.h, s: 1, v: 1 })})`,
            }}
            onPointerDown={(event) => startDrag('sv', event)}
            onPointerMove={(event) => moveDrag('sv', event)}
            onPointerUp={(event) => endDrag('sv', event)}
            onPointerCancel={(event) => endDrag('sv', event)}
            onKeyDown={onSvKeyDown}
          >
            <div
              className="topaz-hsv-thumb"
              style={{
                left: `${hsv.s * 100}%`,
                top: `${(1 - hsv.v) * 100}%`,
                background: currentHex,
              }}
            />
          </div>
          <div
            role="slider"
            tabIndex={0}
            aria-label="card color hue"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Math.round(hsv.h)}
            className="topaz-hue-track mt-2.5"
            onPointerDown={(event) => startDrag('hue', event)}
            onPointerMove={(event) => moveDrag('hue', event)}
            onPointerUp={(event) => endDrag('hue', event)}
            onPointerCancel={(event) => endDrag('hue', event)}
            onKeyDown={onHueKeyDown}
          >
            <div
              className="topaz-hue-thumb"
              style={{ left: `${(hsv.h / 360) * 100}%`, background: currentHex }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <span
              aria-hidden="true"
              className="h-5 w-5 flex-none rounded-full border border-line"
              style={{ background: currentHex }}
            />
            <span className="topaz-canvas-color-readout" aria-label="current color hex">
              {currentHex}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
