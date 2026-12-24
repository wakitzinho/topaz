import type { CSSProperties, ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Plus,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { clamp, DEFAULT_GROUP_COLOR } from '../lib/graph';
import type { GraphSettings } from '../lib/graph';

interface SettingsSectionProps {
  title: string;
  collapsed: boolean;
  onToggle: () => void;
  actions?: ReactNode;
  children: ReactNode;
}

function SettingsSection({
  title,
  collapsed,
  onToggle,
  actions,
  children,
}: SettingsSectionProps) {
  return (
    <section className="topaz-graph-section">
      <div className="topaz-graph-section-header">
        <button
          type="button"
          className="topaz-graph-section-toggle"
          aria-expanded={!collapsed}
          onClick={onToggle}
        >
          {collapsed ? (
            <ChevronRight size={15} aria-hidden="true" />
          ) : (
            <ChevronDown size={15} aria-hidden="true" />
          )}
          <span>{title}</span>
        </button>
        {actions ? <div className="topaz-graph-section-actions">{actions}</div> : null}
      </div>
      <div
        className="topaz-graph-section-body-wrap"
        data-open={!collapsed}
        aria-hidden={collapsed}
        inert={collapsed}
      >
        <div className="topaz-graph-section-body-inner">
          <div className="topaz-graph-section-body">{children}</div>
        </div>
      </div>
    </section>
  );
}

interface ToggleRowProps {
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function ToggleRow({ label, checked, onChange }: ToggleRowProps) {
  return (
    <div className="topaz-graph-row">
      <span className="topaz-graph-row-label">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className="topaz-switch"
        onClick={() => onChange(!checked)}
      >
        <span className="topaz-switch-thumb" aria-hidden="true" />
      </button>
    </div>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  decimals?: number;
  onChange: (next: number) => void;
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  decimals = 2,
  onChange,
}: SliderRowProps) {
  const fill = max > min ? clamp(((value - min) / (max - min)) * 100, 0, 100) : 0;
  const display = value.toFixed(decimals);
  return (
    <div className="topaz-graph-slider">
      <div className="topaz-graph-row-label">{label}</div>
      <div className="topaz-graph-slider-value">{display}</div>
      <input
        type="range"
        className="topaz-range"
        aria-label={label}
        aria-valuetext={display}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--range-fill': `${fill}%` } as CSSProperties}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}

interface GraphSettingsPanelProps {
  settings: GraphSettings;
  onChange: (patch: Partial<GraphSettings>) => void;
  onClose: () => void;
  onReset: () => void;
  onAnimate: () => void;
  saveError?: string | null;
}

export function GraphSettingsPanel({
  settings,
  onChange,
  onClose,
  onReset,
  onAnimate,
  saveError,
}: GraphSettingsPanelProps) {
  const updateGroup = (
    index: number,
    patch: Partial<{ query: string; color: string }>,
  ) => {
    const next = settings.colorGroups.map((group, groupIndex) =>
      groupIndex === index ? { ...group, ...patch } : group,
    );
    onChange({ colorGroups: next });
  };

  const removeGroup = (index: number) => {
    onChange({
      colorGroups: settings.colorGroups.filter((_, groupIndex) => groupIndex !== index),
    });
  };

  const addGroup = () => {
    onChange({
      colorGroups: [
        ...settings.colorGroups,
        { query: '', color: DEFAULT_GROUP_COLOR },
      ],
    });
  };

  return (
    <aside className="topaz-graph-settings topaz-scroll" aria-label="graph settings">
      <SettingsSection
        title="Filters"
        collapsed={settings['collapse-filter']}
        onToggle={() => onChange({ 'collapse-filter': !settings['collapse-filter'] })}
        actions={
          <>
            <button
              type="button"
              className="topaz-graph-icon-btn"
              aria-label="reset graph settings"
              title="reset graph settings"
              onClick={onReset}
            >
              <RotateCcw size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="topaz-graph-icon-btn"
              aria-label="collapse all graph settings"
              title="collapse all sections"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </>
        }
      >
        <div className="topaz-graph-search">
          <Search
            size={14}
            aria-hidden="true"
            className="topaz-graph-search-icon"
          />
          <input
            type="search"
            className="topaz-input topaz-graph-search-input"
            aria-label="Search files"
            placeholder="Search files..."
            value={settings.search}
            onChange={(event) => onChange({ search: event.target.value })}
          />
        </div>
        <ToggleRow
          label="Tags"
          checked={settings.showTags}
          onChange={(next) => onChange({ showTags: next })}
        />
        <ToggleRow
          label="Attachments"
          checked={settings.showAttachments}
          onChange={(next) => onChange({ showAttachments: next })}
        />
        <ToggleRow
          label="Existing files only"
          checked={settings.hideUnresolved}
          onChange={(next) => onChange({ hideUnresolved: next })}
        />
        <ToggleRow
          label="Orphans"
          checked={settings.showOrphans}
          onChange={(next) => onChange({ showOrphans: next })}
        />
      </SettingsSection>

      <SettingsSection
        title="Groups"
        collapsed={settings['collapse-color-groups']}
        onToggle={() =>
          onChange({
            'collapse-color-groups': !settings['collapse-color-groups'],
          })
        }
      >
        <button
          type="button"
          className="topaz-graph-new-group"
          onClick={addGroup}
        >
          <Plus size={14} aria-hidden="true" />
          New group
        </button>
        {settings.colorGroups.length > 0 ? (
          <div className="topaz-graph-groups">
            {settings.colorGroups.map((group, index) => (
              <div key={index} className="topaz-graph-group-row">
                <input
                  type="color"
                  className="topaz-graph-color"
                  aria-label={`Group ${index + 1} color`}
                  value={group.color}
                  onChange={(event) =>
                    updateGroup(index, { color: event.target.value })
                  }
                />
                <input
                  type="text"
                  className="topaz-input topaz-graph-group-input"
                  aria-label={`Group ${index + 1} query`}
                  placeholder="tag:#tag or path:folder"
                  value={group.query}
                  onChange={(event) =>
                    updateGroup(index, { query: event.target.value })
                  }
                />
                <button
                  type="button"
                  className="topaz-graph-icon-btn"
                  aria-label={`remove group ${index + 1}`}
                  title="remove group"
                  onClick={() => removeGroup(index)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </SettingsSection>

      <SettingsSection
        title="Display"
        collapsed={settings['collapse-display']}
        onToggle={() =>
          onChange({ 'collapse-display': !settings['collapse-display'] })
        }
      >
        <ToggleRow
          label="Arrows"
          checked={settings.showArrow}
          onChange={(next) => onChange({ showArrow: next })}
        />
        <SliderRow
          label="Text fade threshold"
          value={settings.textFadeMultiplier}
          min={0}
          max={1}
          step={0.05}
          onChange={(next) => onChange({ textFadeMultiplier: next })}
        />
        <SliderRow
          label="Node size"
          value={settings.nodeSizeMultiplier}
          min={0.1}
          max={5}
          step={0.05}
          onChange={(next) => onChange({ nodeSizeMultiplier: next })}
        />
        <SliderRow
          label="Link thickness"
          value={settings.lineSizeMultiplier}
          min={0.1}
          max={5}
          step={0.05}
          onChange={(next) => onChange({ lineSizeMultiplier: next })}
        />
        <div className="topaz-graph-animate-row">
          <button
            type="button"
            className="topaz-graph-animate-btn"
            onClick={onAnimate}
          >
            Animate
          </button>
        </div>
      </SettingsSection>

      <SettingsSection
        title="Forces"
        collapsed={settings['collapse-forces']}
        onToggle={() =>
          onChange({ 'collapse-forces': !settings['collapse-forces'] })
        }
      >
        <SliderRow
          label="Center force"
          value={settings.centerStrength}
          min={0}
          max={1}
          step={0.01}
          onChange={(next) => onChange({ centerStrength: next })}
        />
        <SliderRow
          label="Repel force"
          value={settings.repelStrength}
          min={0}
          max={30}
          step={0.5}
          onChange={(next) => onChange({ repelStrength: next })}
        />
        <SliderRow
          label="Link force"
          value={settings.linkStrength}
          min={0}
          max={3}
          step={0.05}
          onChange={(next) => onChange({ linkStrength: next })}
        />
        <SliderRow
          label="Link distance"
          value={settings.linkDistance}
          min={30}
          max={600}
          step={10}
          decimals={0}
          onChange={(next) => onChange({ linkDistance: next })}
        />
      </SettingsSection>

      {saveError ? (
        <p role="alert" className="topaz-graph-save-error">
          {saveError}
        </p>
      ) : null}
    </aside>
  );
}
