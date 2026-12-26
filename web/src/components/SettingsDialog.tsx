import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent } from 'react';
import {
  FolderOpen,
  LogOut,
  Palette,
  PenLine,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { getSettings, putSettings } from '../lib/api';
import { useDeleteFont, useLogout, useUpdateSettings, useUploadFont, useVaultSettings } from '../lib/hooks';
import {
  applySettingsToDocument,
  DEFAULT_ACCENT,
  deriveAccent,
  FONT_PRESETS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  fontStackFor,
  hexToHsv,
  hsvToHex,
} from '../lib/settings';
import type { VaultSettings } from '../lib/settings';
import { Modal } from './Modal';

type SettingsTab = 'general' | 'appearance' | 'editor' | 'files';

const TABS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: 'general', label: 'general', icon: SlidersHorizontal },
  { id: 'appearance', label: 'appearance', icon: Palette },
  { id: 'editor', label: 'editor', icon: PenLine },
  { id: 'files', label: 'files', icon: FolderOpen },
];

interface SettingsDialogProps {
  vault: string;
  onClose: () => void;
}

export function SettingsDialog({ vault, onClose }: SettingsDialogProps) {
  const settingsQuery = useVaultSettings(vault);
  const updateMutation = useUpdateSettings(vault);
  const uploadMutation = useUploadFont(vault);
  const deleteFontMutation = useDeleteFont(vault);
  const logoutMutation = useLogout();
  const [tab, setTab] = useState<SettingsTab>('general');
  const [localDraft, setLocalDraft] = useState<VaultSettings | null>(null);
  const draft = localDraft ?? settingsQuery.data ?? null;
  const [saveError, setSaveError] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingRef = useRef<VaultSettings | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Live-preview appearance changes while the dialog is open.
  useEffect(() => {
    if (draft) applySettingsToDocument(draft, vault);
  }, [draft, vault]);

  const flushSave = () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingRef.current;
    if (!pending) return;
    pendingRef.current = null;
    updateMutation.mutate(pending, {
      onError: (error) =>
        setSaveError(error instanceof Error ? error.message : 'could not save settings'),
      onSuccess: () => setSaveError(null),
    });
  };

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      const pending = pendingRef.current;
      if (pending) void putSettings(vault, pending).catch(() => undefined);
    };
  }, [vault]);

  const change = (next: VaultSettings) => {
    setLocalDraft(next);
    pendingRef.current = next;
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(flushSave, 400);
  };

  if (settingsQuery.isPending || !draft) {
    return (
      <Modal onClose={onClose} labelledBy="settings-title">
        <div className="topaz-settings-panel" role="status">
          <p className="px-6 py-8 text-center text-[12px] text-muted">loading settings…</p>
        </div>
      </Modal>
    );
  }

  if (settingsQuery.isError) {
    return (
      <Modal onClose={onClose} labelledBy="settings-title">
        <div className="topaz-settings-panel">
          <p role="alert" className="px-6 py-8 text-center text-[12px] text-danger">
            couldn't load settings — check the server connection.
          </p>
        </div>
      </Modal>
    );
  }

  const handleFontFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const font = await uploadMutation.mutateAsync(file);
      const fresh = await getSettings(vault);
      const next: VaultSettings = {
        ...fresh,
        appearance: { ...fresh.appearance, fontFamily: font.family },
      };
      change(next);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'could not upload font');
    }
  };

  return (
    <Modal onClose={onClose} labelledBy="settings-title">
      <div className="topaz-settings-panel">
        <div className="flex flex-none items-center justify-between border-b border-hairline px-5 py-3">
          <h2 id="settings-title" className="text-[15px] font-semibold text-primary">
            settings
          </h2>
          <button
            type="button"
            className="topaz-icon-btn"
            aria-label="close settings"
            onClick={() => {
              flushSave();
              onClose();
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <nav aria-label="settings sections" className="flex w-[168px] flex-none flex-col gap-1 border-r border-hairline p-3">
            {TABS.map((item) => (
              <button
                key={item.id}
                type="button"
                className="topaz-settings-nav-btn"
                aria-pressed={tab === item.id}
                onClick={() => setTab(item.id)}
              >
                <item.icon size={15} aria-hidden="true" className="flex-none" />
                {item.label}
              </button>
            ))}
            <p className="mt-auto px-2 text-[11px] leading-relaxed text-muted">
              stored per vault in .topaz/settings.json
            </p>
          </nav>

          <div className="topaz-scroll min-w-0 flex-1 overflow-y-auto px-5 py-4">
            {saveError ? (
              <p role="alert" className="mb-3 text-[12px] text-danger">
                {saveError}
              </p>
            ) : null}

            {tab === 'general' ? (
              <div className="space-y-5">
                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-primary">account</h3>
                  <button
                    type="button"
                    className="topaz-btn topaz-btn-ghost h-8"
                    onClick={() => logoutMutation.mutate()}
                    disabled={logoutMutation.isPending}
                  >
                    <LogOut size={15} aria-hidden="true" />
                    sign out
                  </button>
                </section>
                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-primary">updates</h3>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-[12px] leading-relaxed text-secondary">
                      check for updates — self-hosted docker installs update by rebuilding
                      the container, so there is nothing to check from here yet.
                    </p>
                    <button type="button" className="topaz-btn topaz-btn-ghost h-8 flex-none" disabled>
                      <RefreshCw size={14} aria-hidden="true" />
                      check
                    </button>
                  </div>
                </section>
              </div>
            ) : null}

            {tab === 'appearance' ? (
              <div className="space-y-6">
                <section>
                  <h3 className="mb-1 text-[13px] font-medium text-primary">layout</h3>
                  <ToggleRow
                    label="mini sidebar"
                    help="show a narrow app rail to the left of the file sidebar with the logo, sidebar collapse, quick switcher, graph view and new canvas."
                    checked={draft.appearance.showMiniSidebar}
                    onChange={(showMiniSidebar) =>
                      change({
                        ...draft,
                        appearance: { ...draft.appearance, showMiniSidebar },
                      })
                    }
                  />
                </section>

                <section>
                  <h3 className="mb-1 text-[13px] font-medium text-primary">accent color</h3>
                  <p className="mb-3 text-[12px] text-secondary">
                    drag in the square for saturation and brightness, use the strip below
                    for hue. hover, active and soft shades are derived from your pick.
                  </p>
                  <AccentPicker
                    value={draft.appearance.accent}
                    onChange={(accent) =>
                      change({
                        ...draft,
                        appearance: { ...draft.appearance, accent },
                      })
                    }
                  />
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-primary">editor font</h3>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="editor font"
                      className="topaz-input h-8 flex-1"
                      value={draft.appearance.fontFamily}
                      onChange={(event) =>
                        change({
                          ...draft,
                          appearance: { ...draft.appearance, fontFamily: event.target.value },
                        })
                      }
                    >
                      {FONT_PRESETS.map((preset) => (
                        <option key={preset.family} value={preset.family}>
                          {preset.label}
                        </option>
                      ))}
                      {draft.customFonts.map((font) => (
                        <option key={font.file} value={font.family}>
                          {font.family} (uploaded)
                        </option>
                      ))}
                    </select>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".woff2,.woff,.ttf,.otf"
                      className="sr-only"
                      aria-label="upload font file"
                      onChange={(event) => {
                        void handleFontFile(event.target.files?.[0]);
                        event.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      className="topaz-btn topaz-btn-ghost h-8 flex-none"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadMutation.isPending}
                    >
                      <Upload size={14} aria-hidden="true" />
                      upload font…
                    </button>
                    {draft.customFonts.some((f) => f.family === draft.appearance.fontFamily) ? (
                      <button
                        type="button"
                        className="topaz-btn topaz-btn-ghost h-8 flex-none"
                        aria-label="remove uploaded font"
                        onClick={async () => {
                          const font = draft.customFonts.find(
                            (f) => f.family === draft.appearance.fontFamily,
                          );
                          if (!font) return;
                          try {
                            const fresh = await deleteFontMutation.mutateAsync(font);
                            pendingRef.current = null;
                            setLocalDraft(fresh);
                          } catch (error) {
                            setSaveError(
                              error instanceof Error ? error.message : 'could not remove font',
                            );
                          }
                        }}
                        disabled={deleteFontMutation.isPending}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                        remove
                      </button>
                    ) : null}
                  </div>
                  <p
                    className="mt-3 truncate text-secondary"
                    style={{
                      fontFamily: fontStackFor(draft.appearance.fontFamily, draft.customFonts),
                      fontSize: `${draft.appearance.fontSize}px`,
                    }}
                  >
                    the quick brown fox jumps over the lazy dog
                  </p>
                  <p className="mt-1 text-[11px] text-muted">
                    upload a .woff2, .woff, .ttf or .otf file; it is stored in this vault's
                    .topaz/fonts folder.
                  </p>
                </section>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-primary">font size</h3>
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      className="topaz-range"
                      aria-label="font size"
                      min={FONT_SIZE_MIN}
                      max={FONT_SIZE_MAX}
                      step={1}
                      value={draft.appearance.fontSize}
                      onChange={(event) =>
                        change({
                          ...draft,
                          appearance: {
                            ...draft.appearance,
                            fontSize: Number(event.target.value),
                          },
                        })
                      }
                    />
                    <span className="flex-none text-[12px] text-secondary">
                      {draft.appearance.fontSize}px
                    </span>
                  </div>
                </section>
              </div>
            ) : null}

            {tab === 'editor' ? (
              <div className="space-y-1">
                <ToggleRow
                  label="inline title"
                  help="show the filename as an editable heading at the top of the note. off: notes have no forced heading, titles come from filenames, and renaming happens in the file tree."
                  checked={draft.editor.inlineTitle}
                  onChange={(inlineTitle) =>
                    change({ ...draft, editor: { ...draft.editor, inlineTitle } })
                  }
                />
                <ToggleRow
                  label="spellcheck"
                  help="underline spelling mistakes while typing."
                  checked={draft.editor.spellcheck}
                  onChange={(spellcheck) =>
                    change({ ...draft, editor: { ...draft.editor, spellcheck } })
                  }
                />
                <ToggleRow
                  label="readable line length"
                  help="limit the editor to a 760px column. off: notes use the full editor width."
                  checked={draft.editor.readableLineLength}
                  onChange={(readableLineLength) =>
                    change({ ...draft, editor: { ...draft.editor, readableLineLength } })
                  }
                />
              </div>
            ) : null}

            {tab === 'files' ? (
              <div className="space-y-5">
                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-primary">on startup</h3>
                  <select
                    aria-label="default file to open"
                    className="topaz-input h-8 w-full"
                    value={draft.files.startup}
                    onChange={(event) =>
                      change({
                        ...draft,
                        files: { ...draft.files, startup: event.target.value as VaultSettings['files']['startup'] },
                      })
                    }
                  >
                    <option value="vault-picker">vault selection screen</option>
                    <option value="last-opened">last opened note</option>
                    <option value="new-note">new note</option>
                  </select>
                  <p className="mt-1.5 text-[11px] text-muted">
                    applies when opening topaz at the root, using this vault if it was your
                    last opened vault.
                  </p>
                </section>

                <div className="space-y-1">
                  <ToggleRow
                    label="always focus new tabs"
                    help="switch to a note opened in a new tab. off: new tabs open in the background."
                    checked={draft.files.focusNewTabs}
                    onChange={(focusNewTabs) =>
                      change({ ...draft, files: { ...draft.files, focusNewTabs } })
                    }
                  />
                  <ToggleRow
                    label="automatically update internal links"
                    help="on rename or move, rewrite [[wikilinks]] and ![[embeds]] across the vault (heading and alias suffixes are preserved)."
                    checked={draft.files.updateLinks}
                    onChange={(updateLinks) =>
                      change({ ...draft, files: { ...draft.files, updateLinks } })
                    }
                  />
                  <ToggleRow
                    label="confirm before deleting files"
                    help="ask before deleting. off: files delete immediately."
                    checked={draft.files.confirmBeforeDelete}
                    onChange={(confirmBeforeDelete) =>
                      change({ ...draft, files: { ...draft.files, confirmBeforeDelete } })
                    }
                  />
                </div>

                <section>
                  <h3 className="mb-2 text-[13px] font-medium text-primary">deleted files</h3>
                  <div className="space-y-1.5" role="radiogroup" aria-label="deleted files">
                    <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-secondary">
                      <input
                        type="radio"
                        name="delete-mode"
                        className="mt-0.5"
                        checked={draft.files.deleteMode === 'trash'}
                        onChange={() =>
                          change({ ...draft, files: { ...draft.files, deleteMode: 'trash' } })
                        }
                      />
                      <span>
                        move to .topaz/trash
                        <span className="block text-[11px] text-muted">
                          kept inside the vault, hidden from the file tree; restore by moving
                          the file back on disk.
                        </span>
                      </span>
                    </label>
                    <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-secondary">
                      <input
                        type="radio"
                        name="delete-mode"
                        className="mt-0.5"
                        checked={draft.files.deleteMode === 'permanent'}
                        onChange={() =>
                          change({
                            ...draft,
                            files: { ...draft.files, deleteMode: 'permanent' },
                          })
                        }
                      />
                      <span>
                        permanently delete
                        <span className="block text-[11px] text-muted">
                          removed from disk immediately.
                        </span>
                      </span>
                    </label>
                  </div>
                </section>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Modal>
  );
}

function ToggleRow({
  label,
  help,
  checked,
  onChange,
}: {
  label: string;
  help: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="text-[13px] text-primary">{label}</p>
        <p className="mt-0.5 text-[11px] leading-relaxed text-muted">{help}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className="topaz-switch mt-0.5"
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

function AccentPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (hex: string) => void;
}) {
  const hsv = hexToHsv(value);
  const shades = deriveAccent(value);
  const draggingRef = useRef<null | 'sv' | 'hue'>(null);
  // Local override while typing a hex value; cleared when the picker commits.
  const [hexOverride, setHexOverride] = useState<string | null>(null);
  const hexText = hexOverride ?? value;
  const commitHex = (hex: string) => {
    setHexOverride(null);
    onChange(hex);
  };

  function handlePointer(kind: 'sv' | 'hue', event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width === 0) return;
    const px = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    if (kind === 'sv') {
      commitHex(hsvToHex({ h: hsv.h, s: px, v: 1 - py }));
    } else {
      commitHex(hsvToHex({ h: px * 360, s: hsv.s, v: hsv.v }));
    }
  }

  function startDrag(kind: 'sv' | 'hue', event: PointerEvent<HTMLDivElement>) {
    draggingRef.current = kind;
    event.currentTarget.setPointerCapture(event.pointerId);
    handlePointer(kind, event);
  }

  function handleMove(kind: 'sv' | 'hue', event: PointerEvent<HTMLDivElement>) {
    if (draggingRef.current !== kind) return;
    handlePointer(kind, event);
  }

  function endDrag(kind: 'sv' | 'hue') {
    if (draggingRef.current === kind) draggingRef.current = null;
  }

  const onSquareKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const ds = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dv = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
    if (ds === 0 && dv === 0) return;
    event.preventDefault();
    onChange(
      hsvToHex({
        h: hsv.h,
        s: Math.min(1, Math.max(0, hsv.s + ds)),
        v: Math.min(1, Math.max(0, hsv.v + dv)),
      }),
    );
  };

  const onHueKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 10 : 1;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const h = hsv.h + (event.key === 'ArrowRight' ? step : -step);
    commitHex(hsvToHex({ ...hsv, h: ((h % 360) + 360) % 360 }));
  };

  return (
    <div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="accent saturation and brightness"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s * 100)}
        className="topaz-hsv-square"
        style={{
          background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hsvToHex({ h: hsv.h, s: 1, v: 1 })})`,
        }}
        onPointerDown={(event) => startDrag('sv', event)}
        onPointerMove={(event) => handleMove('sv', event)}
        onPointerUp={() => endDrag('sv')}
        onPointerCancel={() => endDrag('sv')}
        onKeyDown={onSquareKeyDown}
      >
        <div
          className="topaz-hsv-thumb"
          style={{
            left: `${hsv.s * 100}%`,
            top: `${(1 - hsv.v) * 100}%`,
            background: shades.accent,
          }}
        />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="accent hue"
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={Math.round(hsv.h)}
        className="topaz-hue-track mt-3"
        onPointerDown={(event) => startDrag('hue', event)}
        onPointerMove={(event) => handleMove('hue', event)}
        onPointerUp={() => endDrag('hue')}
        onPointerCancel={() => endDrag('hue')}
        onKeyDown={onHueKeyDown}
      >
        <div
          className="topaz-hue-thumb"
          style={{ left: `${(hsv.h / 360) * 100}%`, background: shades.accent }}
        />
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span
          aria-hidden="true"
          className="h-7 w-10 flex-none rounded-md border border-hairline"
          style={{ background: shades.accent }}
        />
        <input
          aria-label="accent hex value"
          className="topaz-input h-8 w-[110px] font-mono"
          value={hexText}
          spellCheck={false}
          onChange={(event) => {
            const text = event.target.value;
            setHexOverride(text);
            const trimmed = text.trim();
            if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) onChange(trimmed.toLowerCase());
          }}
          onBlur={() => setHexOverride(null)}
        />
        <button
          type="button"
          className="topaz-btn topaz-btn-ghost h-8"
          onClick={() => commitHex(DEFAULT_ACCENT)}
        >
          reset to imperial gold
        </button>
      </div>
    </div>
  );
}
