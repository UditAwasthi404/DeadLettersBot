import { type CSSProperties, useState } from "react";
import { Minus } from "../design/icons/Minus.tsx";
import { Plus } from "../design/icons/Plus.tsx";
import {
  applySizeSettings,
  clampSize,
  DEFAULT_SIZE_SETTINGS,
  matchingPreset,
  readSizeSettings,
  SIZE_PRESETS,
  SIZE_RANGES,
  type SizeKey,
  type SizeSettings as SizeValues,
  writeSizeSettings,
} from "../design/size-settings.ts";

type CompanionSize = "S" | "M" | "L";

type Props = {
  sidebarWidth: number;
  onSidebarWidth: (width: number, reset?: boolean) => void;
  inspectorWidth: number;
  onInspectorWidth: (width: number) => void;
  companionSize: CompanionSize;
  onCompanionSize: (size: CompanionSize) => void;
};

const DEFAULT_SIDEBAR = 280;
const DEFAULT_INSPECTOR = 360;
const UI_STEPS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

const percent = (value: number) => `${Math.round(value * 100)}%`;
const pixels = (value: number) => `${Math.round(value)}px`;

function Segments<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: Array<{ id: T; label: string }>;
  onChange: (id: T) => void;
}) {
  return (
    <div className="size-segments" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          className={`size-segment${value === option.id ? " is-active" : ""}`}
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Range({
  id,
  label,
  hint,
  value,
  min,
  max,
  step,
  format,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const inputId = `size-${id}`;
  const fill = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  return (
    <div className="size-row">
      <div className="size-row-copy">
        <label className="size-row-label" htmlFor={inputId}>
          {label}
        </label>
        <span className="size-row-hint" id={`${inputId}-hint`}>
          {hint}
        </span>
      </div>
      <div className="size-row-control">
        <input
          id={inputId}
          className="size-range"
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          style={{ "--size-fill": `${fill}%` } as CSSProperties}
          aria-describedby={`${inputId}-hint`}
          aria-valuetext={format(value)}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <span className="size-value" aria-hidden="true">
          {format(value)}
        </span>
      </div>
    </div>
  );
}

export function SizeSettings({
  sidebarWidth,
  onSidebarWidth,
  inspectorWidth,
  onInspectorWidth,
  companionSize,
  onCompanionSize,
}: Props) {
  const [settings, setSettings] = useState<SizeValues>(readSizeSettings);

  const update = (patch: Partial<SizeValues>) => {
    const next = { ...settings };
    for (const [key, value] of Object.entries(patch) as Array<[SizeKey, number]>) {
      next[key] = clampSize(key, value);
    }
    setSettings(next);
    applySizeSettings(next);
    writeSizeSettings(next);
  };

  const range = (key: SizeKey, label: string, hint: string, format = percent) => (
    <Range
      id={key}
      label={label}
      hint={hint}
      value={settings[key]}
      {...SIZE_RANGES[key]}
      format={format}
      onChange={(value) => update({ [key]: value })}
    />
  );

  const ui = SIZE_RANGES.uiScale;
  const isDefault =
    (Object.keys(DEFAULT_SIZE_SETTINGS) as SizeKey[]).every(
      (key) => settings[key] === DEFAULT_SIZE_SETTINGS[key],
    ) &&
    sidebarWidth === DEFAULT_SIDEBAR &&
    inspectorWidth === DEFAULT_INSPECTOR;

  return (
    <div className="size-settings">
      <div className="size-group">
        <span className="size-group-label">Preset</span>
        <Segments
          label="Size preset"
          value={matchingPreset(settings)}
          options={SIZE_PRESETS.map(({ id, label }) => ({ id, label }))}
          onChange={(id) => update(SIZE_PRESETS.find((preset) => preset.id === id)?.values ?? {})}
        />
      </div>

      <div className="size-group">
        <span className="size-group-label">Interface scale</span>
        <div className="size-row">
          <div className="size-row-copy">
            <span className="size-row-label">Zoom</span>
            <span className="size-row-hint">Scales the whole window together.</span>
          </div>
          <div className="size-row-control">
            <div className="size-stepper" role="group" aria-label="Interface zoom">
              <button
                type="button"
                className="size-step"
                aria-label="Zoom out"
                disabled={settings.uiScale <= ui.min}
                onClick={() => update({ uiScale: settings.uiScale - ui.step })}
              >
                <Minus size={14} />
              </button>
              <span className="size-value" aria-live="polite">
                {percent(settings.uiScale)}
              </span>
              <button
                type="button"
                className="size-step"
                aria-label="Zoom in"
                disabled={settings.uiScale >= ui.max}
                onClick={() => update({ uiScale: settings.uiScale + ui.step })}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
        </div>
        <Segments
          label="Zoom level"
          value={settings.uiScale}
          options={UI_STEPS.map((step) => ({ id: step, label: percent(step) }))}
          onChange={(uiScale) => update({ uiScale })}
        />
      </div>

      <div className="size-group">
        <span className="size-group-label">Text and icons</span>
        {range("textScale", "Text size", "Changes text without resizing the layout.")}
        {range("lineScale", "Line spacing", "Space between lines of text.")}
        {range("iconScale", "Icon size", "Icons in buttons, menus and navigation.")}
        {range("avatarScale", "Avatar size", "Agent and account pictures.")}
      </div>

      <div className="size-group">
        <span className="size-group-label">Layout</span>
        {range("spaceScale", "Spacing", "Padding and gaps between elements.")}
        {range("radiusScale", "Corner roundness", "0% gives square corners.")}
        {range("chatWidth", "Chat width", "Maximum width of the conversation and composer.", pixels)}
        <Range
          id="sidebar"
          label="Sidebar width"
          hint="Width of the left panel."
          value={sidebarWidth}
          min={180}
          max={420}
          step={1}
          format={pixels}
          onChange={onSidebarWidth}
        />
        <Range
          id="inspector"
          label="Inspector width"
          hint="Width of the right panel."
          value={inspectorWidth}
          min={320}
          max={440}
          step={1}
          format={pixels}
          onChange={onInspectorWidth}
        />
      </div>

      <div className="size-group">
        <span className="size-group-label">Companion</span>
        <div className="size-row">
          <div className="size-row-copy">
            <span className="size-row-label">Companion size</span>
            <span className="size-row-hint">The floating companion on your desktop.</span>
          </div>
          <div className="size-row-control">
            <Segments<CompanionSize>
              label="Companion size"
              value={companionSize}
              options={[
                { id: "S", label: "Small" },
                { id: "M", label: "Medium" },
                { id: "L", label: "Large" },
              ]}
              onChange={onCompanionSize}
            />
          </div>
        </div>
      </div>

      <div className="size-footer">
        <button
          type="button"
          className="size-reset"
          disabled={isDefault}
          onClick={() => {
            update(DEFAULT_SIZE_SETTINGS);
            onSidebarWidth(DEFAULT_SIDEBAR, true);
            onInspectorWidth(DEFAULT_INSPECTOR);
          }}
        >
          Reset sizes
        </button>
      </div>
    </div>
  );
}
