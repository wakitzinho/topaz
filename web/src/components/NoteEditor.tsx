import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ApiError, conflictFromError, createNote, putNote } from '../lib/api';
import { textStats } from '../lib/format';
import type { SaveStatus, TextStats } from '../lib/format';
import { copyPathFor, noteRoute, vaultRoute } from '../lib/routes';
import type { ConflictPayload, Note } from '../lib/types';
import { useCodeMirror } from '../editor/useCodeMirror';

const AUTOSAVE_DELAY_MS = 600;

interface NoteEditorProps {
  vault: string;
  path: string;
  initialNote: Note;
  onStatusChange: (status: SaveStatus) => void;
  onStatsChange: (stats: TextStats) => void;
}

export function NoteEditor({
  vault,
  path,
  initialNote,
  onStatusChange,
  onStatsChange,
}: NoteEditorProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [status, setStatusState] = useState<SaveStatus>('saved');
  const [conflict, setConflictState] = useState<ConflictPayload | null>(null);
  const conflictRef = useRef<ConflictPayload | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);

  const initialRef = useRef(initialNote);
  const latestContentRef = useRef(initialNote.content);
  const savedContentRef = useRef(initialNote.content);
  const baseHashRef = useRef<string | null>(initialNote.hash);
  const timerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const saveNowRef = useRef<(force?: boolean) => void>(() => {});

  const setStatus = useCallback(
    (next: SaveStatus) => {
      setStatusState(next);
      onStatusChange(next);
    },
    [onStatusChange],
  );

  const reportStats = useCallback(
    (content: string) => {
      onStatsChange(textStats(content));
    },
    [onStatsChange],
  );

  useEffect(() => {
    reportStats(initialRef.current.content);
    onStatusChange('saved');
  }, [onStatsChange, onStatusChange, reportStats]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const scheduleSave = useCallback(
    (delay = AUTOSAVE_DELAY_MS) => {
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        saveNowRef.current();
      }, delay);
    },
    [clearTimer],
  );

  const saveNow = useCallback(
    async (force = false) => {
      clearTimer();
      if (conflictRef.current) return;

      const content = latestContentRef.current;
      if (!force && content === savedContentRef.current) {
        setStatus('saved');
        return;
      }
      if (savingRef.current) {
        pendingRef.current = true;
        return;
      }

      savingRef.current = true;
      setSaveError(null);
      setStatus('saving');
      try {
        const updated = await putNote(vault, {
          path,
          content,
          baseHash: baseHashRef.current,
        });
        baseHashRef.current = updated.hash;
        savedContentRef.current = updated.content;
        queryClient.setQueryData(['note', vault, path], updated);
        if (latestContentRef.current !== savedContentRef.current) {
          setStatus('dirty');
          scheduleSave();
        } else {
          setStatus('saved');
        }
      } catch (error) {
        const payload = conflictFromError(error);
        if (payload) {
          conflictRef.current = payload;
          setConflictState(payload);
          setStatus('conflict');
        } else {
          setStatus('error');
          setSaveError(error instanceof Error ? error.message : 'could not save note');
        }
      } finally {
        savingRef.current = false;
        if (
          pendingRef.current &&
          !conflictRef.current &&
          latestContentRef.current !== savedContentRef.current
        ) {
          scheduleSave();
        }
        pendingRef.current = false;
      }
    },
    [clearTimer, path, queryClient, scheduleSave, setStatus, vault],
  );

  useEffect(() => {
    saveNowRef.current = (force?: boolean) => {
      void saveNow(force);
    };
  }, [saveNow]);

  const handleChange = useCallback(
    (doc: string) => {
      latestContentRef.current = doc;
      reportStats(doc);
      if (conflictRef.current) {
        setStatus('conflict');
        return;
      }
      if (doc === savedContentRef.current) {
        clearTimer();
        setStatus('saved');
      } else {
        setStatus('dirty');
        scheduleSave();
      }
    },
    [clearTimer, reportStats, scheduleSave, setStatus],
  );

  const { containerRef, setContent } = useCodeMirror({
    initialDoc: initialNote.content,
    onChange: handleChange,
  });

  // Flush pending edits when leaving the note.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (conflictRef.current) return;
      const content = latestContentRef.current;
      if (content !== savedContentRef.current) {
        const hash = baseHashRef.current;
        void putNote(vault, { path, content, baseHash: hash })
          .then((updated) => {
            queryClient.setQueryData(['note', vault, path], updated);
          })
          .catch(() => undefined);
      }
    };
  }, [path, queryClient, vault]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveNowRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleKeepMine = useCallback(() => {
    const current = conflictRef.current;
    if (!current) return;
    conflictRef.current = null;
    setConflictState(null);
    baseHashRef.current = current.current?.hash ?? null;
    setSaveError(null);
    setStatus('dirty');
    saveNowRef.current(true);
  }, [setStatus]);

  const handleReloadTheirs = useCallback(() => {
    const current = conflictRef.current;
    if (!current) return;
    conflictRef.current = null;
    setConflictState(null);
    if (!current.current) {
      navigate(vaultRoute(vault), { replace: true });
      return;
    }
    const disk = current.current;
    baseHashRef.current = disk.hash;
    savedContentRef.current = disk.content;
    latestContentRef.current = disk.content;
    setContent(disk.content);
    reportStats(disk.content);
    queryClient.setQueryData(['note', vault, path], disk);
    setSaveError(null);
    setStatus('saved');
  }, [navigate, path, queryClient, reportStats, setContent, setStatus, vault]);

  const handleSaveCopy = useCallback(async () => {
    if (copyBusy) return;
    setCopyBusy(true);
    setSaveError(null);
    try {
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const copyPath = copyPathFor(path, attempt);
        try {
          const copy = await createNote(vault, {
            path: copyPath,
            content: latestContentRef.current,
          });
          queryClient.setQueryData(['note', vault, copy.path], copy);
          await queryClient.invalidateQueries({ queryKey: ['files', vault] });
          setCopyBusy(false);
          navigate(noteRoute(vault, copy.path));
          return;
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            continue;
          }
          throw error;
        }
      }
      setSaveError('could not find a free copy name');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'could not save copy');
    } finally {
      setCopyBusy(false);
    }
  }, [copyBusy, navigate, path, queryClient, vault]);

  const deleted = conflict !== null && !conflict.current;

  return (
    <div className="flex h-full min-h-0 flex-col bg-editor">
      {conflict ? (
        <div
          role="alert"
          className="flex flex-none flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline border-l-2 border-l-danger bg-elevated px-3 py-2"
        >
          <div className="min-w-[180px] flex-1">
            <p className="text-[13px] font-medium text-primary">
              {deleted ? 'this note was deleted on disk' : 'this note changed on disk'}
            </p>
            <p className="text-[12px] text-secondary">
              {deleted
                ? 'keep your version to write it back, or close the note.'
                : 'pick which version to keep before saving again.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="topaz-btn topaz-btn-primary"
              onClick={handleKeepMine}
              disabled={copyBusy}
            >
              keep mine
            </button>
            <button
              type="button"
              className="topaz-btn topaz-btn-ghost"
              onClick={handleReloadTheirs}
              disabled={copyBusy}
            >
              {deleted ? 'close note' : 'reload theirs'}
            </button>
            {!deleted ? (
              <button
                type="button"
                className="topaz-btn topaz-btn-ghost"
                onClick={() => void handleSaveCopy()}
                disabled={copyBusy}
              >
                {copyBusy ? 'saving copy…' : 'save as copy'}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {saveError && !conflict ? (
        <div
          role="alert"
          className="flex flex-none items-center justify-between gap-3 border-b border-hairline bg-elevated px-3 py-2 text-[12px] text-danger"
        >
          <span className="min-w-0 truncate">
            couldn't save your changes{saveError ? ` — ${saveError}` : ''}
          </span>
          <button
            type="button"
            className="topaz-btn topaz-btn-ghost h-6"
            onClick={() => saveNowRef.current()}
          >
            retry
          </button>
        </div>
      ) : null}

      <div
        ref={containerRef}
        className="topaz-editor min-h-0 flex-1 overflow-hidden"
        data-status={status}
      />
    </div>
  );
}
