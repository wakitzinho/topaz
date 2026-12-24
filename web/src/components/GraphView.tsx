import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getGraph, getGraphSettings, putGraphSettings } from '../lib/api';
import { buildVisibleGraph, DEFAULT_GRAPH_SETTINGS, normalizeGraphSettings } from '../lib/graph';
import type { GraphSettings } from '../lib/graph';
import { EmptyState } from './EmptyState';
import { GraphCanvas } from './GraphCanvas';
import { GraphSettingsPanel } from './GraphSettingsPanel';

const SAVE_DELAY_MS = 350;
const SCALE_SAVE_DELAY_MS = 180;

interface GraphViewProps {
  vault: string;
  onOpenNote: (path: string) => void;
}

export function GraphView({ vault, onOpenNote }: GraphViewProps) {
  const queryClient = useQueryClient();

  const graphQuery = useQuery({
    queryKey: ['graph', vault],
    queryFn: () => getGraph(vault),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const settingsQuery = useQuery({
    queryKey: ['graph-settings', vault],
    queryFn: () => getGraphSettings(vault),
    retry: false,
    refetchOnWindowFocus: false,
  });

  const [override, setOverride] = useState<GraphSettings | null>(null);
  const settings = useMemo(
    () => override ?? normalizeGraphSettings(settingsQuery.data),
    [override, settingsQuery.data],
  );
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const [saveError, setSaveError] = useState<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingRef = useRef<GraphSettings | null>(null);
  const scaleTimerRef = useRef<number | null>(null);
  const pendingScaleRef = useRef<number | null>(null);

  const [animateSignal, setAnimateSignal] = useState(0);

  const persist = useCallback(
    async (next: GraphSettings) => {
      try {
        const saved = await putGraphSettings(vault, next);
        queryClient.setQueryData(['graph-settings', vault], saved);
        setSaveError(null);
      } catch (error) {
        setSaveError(
          error instanceof Error
            ? error.message
            : 'could not save graph settings',
        );
      }
    },
    [queryClient, vault],
  );

  const scheduleSave = useCallback(
    (next: GraphSettings) => {
      pendingRef.current = next;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending) void persist(pending);
      }, SAVE_DELAY_MS);
    },
    [persist],
  );

  const updateSettings = useCallback(
    (patch: Partial<GraphSettings>) => {
      const next = { ...settingsRef.current, ...patch };
      if (
        'collapse-filter' in patch ||
        'collapse-color-groups' in patch ||
        'collapse-display' in patch ||
        'collapse-forces' in patch
      ) {
        const anyExpanded =
          !next['collapse-filter'] ||
          !next['collapse-color-groups'] ||
          !next['collapse-display'] ||
          !next['collapse-forces'];
        next.close = !anyExpanded;
      }
      settingsRef.current = next;
      setOverride(next);
      scheduleSave(next);
    },
    [scheduleSave],
  );

  const collapseAllSections = useCallback(() => {
    updateSettings({
      'collapse-filter': true,
      'collapse-color-groups': true,
      'collapse-display': true,
      'collapse-forces': true,
      close: true,
    });
  }, [updateSettings]);

  const resetSettings = useCallback(() => {
    const current = settingsRef.current;
    const next = normalizeGraphSettings({
      ...DEFAULT_GRAPH_SETTINGS,
      close: current.close,
      'collapse-filter': current['collapse-filter'],
      'collapse-color-groups': current['collapse-color-groups'],
      'collapse-display': current['collapse-display'],
      'collapse-forces': current['collapse-forces'],
    });
    settingsRef.current = next;
    setOverride(next);
    scheduleSave(next);
  }, [scheduleSave]);

  const handleScaleChange = useCallback(
    (scale: number) => {
      pendingScaleRef.current = scale;
      if (scaleTimerRef.current !== null) return;
      scaleTimerRef.current = window.setTimeout(() => {
        scaleTimerRef.current = null;
        const pending = pendingScaleRef.current;
        pendingScaleRef.current = null;
        if (pending !== null) updateSettings({ scale: pending });
      }, SCALE_SAVE_DELAY_MS);
    },
    [updateSettings],
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (scaleTimerRef.current !== null) {
        window.clearTimeout(scaleTimerRef.current);
        scaleTimerRef.current = null;
      }
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending) void putGraphSettings(vault, pending).catch(() => {});
    };
  }, [vault]);

  const graphData = graphQuery.data;
  const visible = useMemo(() => {
    if (!graphData) return null;
    return buildVisibleGraph(graphData, {
      search: settings.search,
      showTags: settings.showTags,
      showAttachments: settings.showAttachments,
      hideUnresolved: settings.hideUnresolved,
      showOrphans: settings.showOrphans,
    });
  }, [
    graphData,
    settings.search,
    settings.showTags,
    settings.showAttachments,
    settings.hideUnresolved,
    settings.showOrphans,
  ]);

  if (graphQuery.isPending || settingsQuery.isPending) {
    return (
      <div
        role="status"
        className="flex h-full items-center justify-center bg-editor text-[12px] text-muted"
      >
        loading graph…
      </div>
    );
  }

  if (graphQuery.isError) {
    return (
      <div className="flex h-full items-center justify-center bg-editor">
        <EmptyState
          title="couldn't load graph"
          description="check the server connection and try again."
          action={
            <button
              type="button"
              className="topaz-btn topaz-btn-primary"
              onClick={() => void graphQuery.refetch()}
            >
              retry
            </button>
          }
        />
      </div>
    );
  }

  const panelError =
    saveError ??
    (settingsQuery.isError ? 'could not load saved graph settings' : null);

  return (
    <div className="topaz-graph-view relative h-full min-h-0 overflow-hidden bg-editor">
      {visible ? (
        <GraphCanvas
          visible={visible}
          settings={settings}
          onOpenNote={onOpenNote}
          onScaleChange={handleScaleChange}
          animateSignal={animateSignal}
        />
      ) : null}

      {visible && visible.nodes.length === 0 ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <EmptyState
            title="no links yet"
            description="notes and links in this vault will show up here."
          />
        </div>
      ) : null}

      <GraphSettingsPanel
        settings={settings}
        onChange={updateSettings}
        onClose={collapseAllSections}
        onReset={resetSettings}
        onAnimate={() => setAnimateSignal((value) => value + 1)}
        saveError={panelError}
      />
    </div>
  );
}
