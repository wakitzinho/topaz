import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  ApiError,
  conflictFromError,
  createNote,
  fileOperationErrorMessage,
  getGraphSettings,
  moveNote,
  putNote,
} from '../lib/api';
import { useBookmarkStore } from '../lib/bookmarks';
import { textStats } from '../lib/format';
import { colorForTag, normalizeGraphSettings } from '../lib/graph';
import type { ColorGroup } from '../lib/graph';
import type { SaveStatus, TextStats } from '../lib/format';
import { cachedSettings, invalidateVaultFiles } from '../lib/hooks';
import { clearNoteDraft, setNoteDraft } from '../lib/noteDrafts';
import { consumeMovedNotePath } from '../lib/noteMoves';
import {
  composeNoteContent,
  parseNoteContent,
  sanitizeNoteTitle,
  withNoteTitle,
} from '../lib/noteTitle';
import {
  copyPathFor,
  markdownName,
  noteRoute,
  noteTitleFromPath,
  replaceFileName,
  vaultRoute,
} from '../lib/routes';
import type { ConflictPayload, Note } from '../lib/types';
import { useCodeMirror } from '../editor/useCodeMirror';
import { resolveAttachmentSrc } from '../editor/livePreview';

const AUTOSAVE_DELAY_MS = 600;
const TITLE_SYNC_DELAY_MS = 500;

let pendingTitleSelection: { start: number; end: number } | null = null;

interface NoteEditorProps {
  vault: string;
  path: string;
  initialNote: Note;
  onStatusChange: (status: SaveStatus) => void;
  onStatsChange: (stats: TextStats) => void;
  onPathMoved?: (from: string, to: string) => void;
  /** When false, notes carry no forced H1: the filename is the title. */
  inlineTitle?: boolean;
  spellcheck?: boolean;
}

function composeForMode(inlineTitle: boolean, title: string, body: string): string {
  return inlineTitle ? composeNoteContent(title, body) : body;
}

interface CommitTitleOptions {
  restoreFocus?: boolean;
  fallbackToStem?: boolean;
}

export function NoteEditor({
  vault,
  path,
  initialNote,
  onStatusChange,
  onStatsChange,
  onPathMoved,
  inlineTitle = true,
  spellcheck = true,
}: NoteEditorProps) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const initial = inlineTitle
    ? parseNoteContent(initialNote.content, path)
    : {
        title: noteTitleFromPath(path),
        body: initialNote.content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'),
      };
  const initialCanonical = composeForMode(inlineTitle, initial.title, initial.body);

  const [status, setStatusState] = useState<SaveStatus>('saved');
  const [conflict, setConflictState] = useState<ConflictPayload | null>(null);
  const conflictRef = useRef<ConflictPayload | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [copyBusy, setCopyBusy] = useState(false);
  const [title, setTitleState] = useState(initial.title);
  const [renaming, setRenaming] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);

  const titleRef = useRef(initial.title);
  const currentStemRef = useRef(noteTitleFromPath(path));
  const bodyRef = useRef(initial.body);
  const latestContentRef = useRef(initialCanonical);
  const savedContentRef = useRef(initialNote.content);
  const baseHashRef = useRef<string | null>(initialNote.hash);

  const timerRef = useRef<number | null>(null);
  const titleTimerRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const pendingRef = useRef(false);
  const renamingRef = useRef(false);
  const reconcileStartedRef = useRef(false);
  const savingPromiseRef = useRef<Promise<void> | null>(null);
  const saveNowRef = useRef<(force?: boolean) => Promise<void>>(async () => {});
  const commitTitleRef = useRef<(raw: string, options?: CommitTitleOptions) => Promise<void>>(
    async () => {},
  );
  const onPathMovedRef = useRef(onPathMoved);

  useEffect(() => {
    onPathMovedRef.current = onPathMoved;
  }, [onPathMoved]);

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
    reportStats(initialCanonical);
    onStatusChange('saved');
  }, [initialCanonical, onStatsChange, onStatusChange, reportStats]);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const clearTitleTimer = useCallback(() => {
    if (titleTimerRef.current !== null) {
      window.clearTimeout(titleTimerRef.current);
      titleTimerRef.current = null;
    }
  }, []);

  const scheduleSave = useCallback(
    (delay = AUTOSAVE_DELAY_MS) => {
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        void saveNowRef.current();
      }, delay);
    },
    [clearTimer],
  );

  const saveNow = useCallback(
    async (force = false) => {
      clearTimer();
      if (conflictRef.current) return;
      if (sanitizeNoteTitle(titleRef.current) !== currentStemRef.current) {
        return;
      }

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
      const operation = (async () => {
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
          savingPromiseRef.current = null;
          if (
            pendingRef.current &&
            !conflictRef.current &&
            latestContentRef.current !== savedContentRef.current
          ) {
            scheduleSave();
          }
          pendingRef.current = false;
        }
      })();
      savingPromiseRef.current = operation;
      await operation;
    },
    [clearTimer, path, queryClient, scheduleSave, setStatus, vault],
  );

  useEffect(() => {
    saveNowRef.current = saveNow;
  }, [saveNow]);

  const commitTitle = useCallback(
    async (raw: string, options: CommitTitleOptions = {}) => {
      clearTitleTimer();
      clearTimer();
      if (renamingRef.current) return;
      if (conflictRef.current) {
        setStatus('conflict');
        return;
      }
      const clean = sanitizeNoteTitle(raw);
      const oldStem = currentStemRef.current;
      const desiredContent = composeForMode(inlineTitle, clean, bodyRef.current);

      if (clean !== raw) {
        titleRef.current = clean;
        setTitleState(clean);
      }
      latestContentRef.current = desiredContent;
      setNoteDraft(vault, path, desiredContent);

      if (clean === oldStem) {
        if (desiredContent !== savedContentRef.current) {
          await saveNowRef.current(true);
        } else {
          setStatus('saved');
        }
        return;
      }

      renamingRef.current = true;
      setRenaming(true);
      setSaveError(null);
      setStatus('saving');
      const targetPath = replaceFileName(path, markdownName(clean));
      try {
        if (savingPromiseRef.current) {
          await savingPromiseRef.current;
        }
        clearTimer();
        pendingRef.current = false;
        if (conflictRef.current) {
          titleRef.current = oldStem;
          setTitleState(oldStem);
          const restored = composeForMode(inlineTitle, oldStem, bodyRef.current);
          latestContentRef.current = restored;
          setNoteDraft(vault, path, restored);
          setStatus('conflict');
          return;
        }
        const finalContent = composeForMode(inlineTitle, clean, bodyRef.current);
        latestContentRef.current = finalContent;
        setNoteDraft(vault, path, finalContent);
        const moved = await moveNote(vault, {
          path,
          targetPath,
          content: finalContent,
          updateLinks: cachedSettings(queryClient, vault).files.updateLinks,
        });
        baseHashRef.current = moved.hash;
        savedContentRef.current = moved.content;
        latestContentRef.current = moved.content;
        const movedStem = noteTitleFromPath(moved.path);
        currentStemRef.current = movedStem;
        titleRef.current = movedStem;
        setTitleState(movedStem);
        queryClient.removeQueries({ queryKey: ['note', vault, path], exact: true });
        queryClient.setQueryData(['note', vault, moved.path], moved);
        useBookmarkStore.getState().moveBookmark(vault, path, moved.path);
        invalidateVaultFiles(queryClient, vault);
        if (cachedSettings(queryClient, vault).files.updateLinks) {
          void queryClient.invalidateQueries({ queryKey: ['note', vault] });
        }
        clearNoteDraft(vault, path);
        setStatus('saved');
        if (
          options.restoreFocus &&
          titleInputRef.current &&
          document.activeElement === titleInputRef.current
        ) {
          pendingTitleSelection = {
            start: titleInputRef.current.selectionStart ?? movedStem.length,
            end: titleInputRef.current.selectionEnd ?? movedStem.length,
          };
        }
        if (onPathMovedRef.current) {
          onPathMovedRef.current(path, moved.path);
        } else {
          navigate(noteRoute(vault, moved.path), { replace: true });
        }
      } catch (error) {
        if (
          options.fallbackToStem &&
          clean !== oldStem &&
          error instanceof ApiError &&
          error.status === 409
        ) {
          titleRef.current = oldStem;
          setTitleState(oldStem);
          const fallbackContent = composeForMode(inlineTitle, oldStem, bodyRef.current);
          latestContentRef.current = fallbackContent;
          setNoteDraft(vault, path, fallbackContent);
          if (fallbackContent !== savedContentRef.current) {
            await saveNowRef.current(true);
          }
        } else {
          titleRef.current = oldStem;
          setTitleState(oldStem);
          const restored = composeForMode(inlineTitle, oldStem, bodyRef.current);
          latestContentRef.current = restored;
          setNoteDraft(vault, path, restored);
          if (mountedRef.current) {
            setSaveError(fileOperationErrorMessage(error, 'could not rename note'));
            setStatus(restored === savedContentRef.current ? 'saved' : 'dirty');
          }
          if (restored !== savedContentRef.current) {
            if (mountedRef.current) {
              scheduleSave();
            } else {
              void saveNowRef.current(true);
            }
          }
        }
      } finally {
        renamingRef.current = false;
        if (mountedRef.current) setRenaming(false);
      }
    },
    [
      clearTimer,
      clearTitleTimer,
      inlineTitle,
      navigate,
      path,
      queryClient,
      saveNowRef,
      scheduleSave,
      setStatus,
      vault,
    ],
  );

  useEffect(() => {
    commitTitleRef.current = commitTitle;
  }, [commitTitle]);

  // Reconcile legacy notes on open: the first line must be an H1 matching the filename.
  useEffect(() => {
    if (reconcileStartedRef.current) return;
    reconcileStartedRef.current = true;
    if (titleRef.current !== currentStemRef.current) {
      void commitTitleRef.current(titleRef.current, { fallbackToStem: true });
    } else if (latestContentRef.current !== savedContentRef.current) {
      void saveNowRef.current(true);
    }
  }, []);

  useEffect(() => {
    const pending = pendingTitleSelection;
    if (!pending) return;
    pendingTitleSelection = null;
    const input = titleInputRef.current;
    if (!input) return;
    input.focus({ preventScroll: true });
    const max = input.value.length;
    input.setSelectionRange(Math.min(pending.start, max), Math.min(pending.end, max));
  }, []);

  const handleTitleChange = useCallback(
    (value: string) => {
      titleRef.current = value;
      setTitleState(value);
      const content = composeForMode(inlineTitle, value, bodyRef.current);
      latestContentRef.current = content;
      setNoteDraft(vault, path, content);
      reportStats(content);
      clearTimer();
      clearTitleTimer();
      if (conflictRef.current) {
        setStatus('conflict');
        return;
      }
      const currentStem = currentStemRef.current;
      const clean = sanitizeNoteTitle(value);
      const safe = value.trim().length > 0 && clean === value;
      if (value === currentStem) {
        if (content === savedContentRef.current) {
          setStatus('saved');
        } else {
          setStatus('dirty');
          scheduleSave();
        }
        return;
      }
      setStatus('dirty');
      if (safe) {
        titleTimerRef.current = window.setTimeout(() => {
          titleTimerRef.current = null;
          void commitTitleRef.current(value, { restoreFocus: true });
        }, TITLE_SYNC_DELAY_MS);
      }
    },
    [clearTimer, clearTitleTimer, inlineTitle, path, reportStats, scheduleSave, setStatus, vault],
  );

  const handleBodyChange = useCallback(
    (doc: string) => {
      bodyRef.current = doc;
      const content = composeForMode(inlineTitle, titleRef.current, doc);
      latestContentRef.current = content;
      setNoteDraft(vault, path, content);
      reportStats(content);
      if (conflictRef.current) {
        setStatus('conflict');
        return;
      }
      if (content === savedContentRef.current) {
        clearTimer();
        setStatus('saved');
        return;
      }
      setStatus('dirty');
      if (titleRef.current !== currentStemRef.current) {
        const titleValue = titleRef.current;
        const clean = sanitizeNoteTitle(titleValue);
        if (
          titleValue.trim().length > 0 &&
          clean === titleValue &&
          titleTimerRef.current === null
        ) {
          clearTitleTimer();
          titleTimerRef.current = window.setTimeout(() => {
            titleTimerRef.current = null;
            void commitTitleRef.current(titleValue, { restoreFocus: false });
          }, TITLE_SYNC_DELAY_MS);
        }
        return;
      }
      scheduleSave();
    },
    [clearTimer, clearTitleTimer, inlineTitle, path, reportStats, scheduleSave, setStatus, vault],
  );

  const resolveImageSrc = useCallback(
    (target: string) => resolveAttachmentSrc(vault, path, target),
    [path, vault],
  );

  const graphSettingsQuery = useQuery({
    queryKey: ['graph-settings', vault],
    queryFn: () => getGraphSettings(vault),
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const colorGroups = useMemo<ColorGroup[]>(
    () => normalizeGraphSettings(graphSettingsQuery.data).colorGroups,
    [graphSettingsQuery.data],
  );

  const resolveTagColor = useCallback(
    (tag: string) => colorForTag(tag, colorGroups) ?? undefined,
    [colorGroups],
  );

  const { containerRef, setContent } = useCodeMirror({
    initialDoc: initial.body,
    onChange: handleBodyChange,
    resolveImageSrc,
    resolveTagColor,
    spellcheck,
  });

  // Flush pending edits when leaving the note (tab switch, close, or rename).
  useEffect(() => {
    const cleanupPath = path;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (titleTimerRef.current !== null) {
        window.clearTimeout(titleTimerRef.current);
        titleTimerRef.current = null;
      }
      if (renamingRef.current) {
        // The in-flight rename owns the flush and cache updates.
        return;
      }

      const run = async () => {
        if (savingPromiseRef.current) {
          try {
            await savingPromiseRef.current;
          } catch {
            // The pending save already reported its own error.
          }
        }

        const moved = consumeMovedNotePath(cleanupPath);
        if (moved) {
          const destination = moved.path;
          let content = latestContentRef.current;
          if (moved.title && inlineTitle) {
            content = withNoteTitle(content, moved.title, destination);
          }
          const expected = moved.content ?? savedContentRef.current;
          if (!conflictRef.current && content !== expected) {
            try {
              const updated = await putNote(vault, {
                path: destination,
                content,
                baseHash: moved.baseHash ?? baseHashRef.current,
              });
              queryClient.setQueryData(['note', vault, updated.path], updated);
              if (destination !== cleanupPath) {
                queryClient.removeQueries({
                  queryKey: ['note', vault, cleanupPath],
                  exact: true,
                });
              }
              savedContentRef.current = updated.content;
              baseHashRef.current = updated.hash;
            } catch {
              // Best-effort flush; the next open will surface conflicts.
            }
          }
          clearNoteDraft(vault, cleanupPath);
          return;
        }

        if (conflictRef.current) {
          clearNoteDraft(vault, cleanupPath);
          return;
        }

        const oldStem = currentStemRef.current;
        const clean = sanitizeNoteTitle(titleRef.current);
        if (clean !== oldStem) {
          const targetPath = replaceFileName(cleanupPath, markdownName(clean));
          if (targetPath !== cleanupPath) {
            const content = composeForMode(inlineTitle, clean, bodyRef.current);
            try {
              const movedNote = await moveNote(vault, {
                path: cleanupPath,
                targetPath,
                content,
                updateLinks: cachedSettings(queryClient, vault).files.updateLinks,
              });
              baseHashRef.current = movedNote.hash;
              savedContentRef.current = movedNote.content;
              latestContentRef.current = movedNote.content;
              currentStemRef.current = noteTitleFromPath(movedNote.path);
              queryClient.removeQueries({
                queryKey: ['note', vault, cleanupPath],
                exact: true,
              });
              queryClient.setQueryData(['note', vault, movedNote.path], movedNote);
              useBookmarkStore
                .getState()
                .moveBookmark(vault, cleanupPath, movedNote.path);
              invalidateVaultFiles(queryClient, vault);
              clearNoteDraft(vault, cleanupPath);
              onPathMovedRef.current?.(cleanupPath, movedNote.path);
              return;
            } catch {
              // Fall through and keep the existing filename with its heading.
            }
          }
        }

        const content = composeForMode(inlineTitle, oldStem, bodyRef.current);
        if (content !== savedContentRef.current) {
          try {
            const updated = await putNote(vault, {
              path: cleanupPath,
              content,
              baseHash: baseHashRef.current,
            });
            queryClient.setQueryData(['note', vault, updated.path], updated);
            savedContentRef.current = updated.content;
            baseHashRef.current = updated.hash;
          } catch {
            // Best-effort flush; the next open will surface conflicts.
          }
        }
        clearNoteDraft(vault, cleanupPath);
      };
      void run();
    };
  }, [inlineTitle, path, queryClient, vault]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      if (
        titleRef.current !== currentStemRef.current ||
        titleTimerRef.current !== null ||
        sanitizeNoteTitle(titleRef.current) !== currentStemRef.current
      ) {
        void commitTitleRef.current(titleRef.current, { restoreFocus: false });
      } else {
        void saveNowRef.current();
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
    if (sanitizeNoteTitle(titleRef.current) !== currentStemRef.current) {
      void commitTitleRef.current(titleRef.current, { restoreFocus: false });
    } else {
      void saveNowRef.current(true);
    }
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
    const parsed = inlineTitle
      ? parseNoteContent(disk.content, path)
      : {
          title: noteTitleFromPath(path),
          body: disk.content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'),
        };
    const canonical = composeForMode(inlineTitle, parsed.title, parsed.body);
    baseHashRef.current = disk.hash;
    savedContentRef.current = disk.content;
    latestContentRef.current = canonical;
    titleRef.current = parsed.title;
    setTitleState(parsed.title);
    currentStemRef.current = noteTitleFromPath(path);
    bodyRef.current = parsed.body;
    setNoteDraft(vault, path, canonical);
    setContent(parsed.body);
    reportStats(disk.content);
    queryClient.setQueryData(['note', vault, path], disk);
    setSaveError(null);
    if (parsed.title !== noteTitleFromPath(path)) {
      void commitTitleRef.current(parsed.title, { fallbackToStem: true });
    } else if (canonical !== disk.content) {
      setStatus('dirty');
      scheduleSave();
    } else {
      setStatus('saved');
    }
  }, [inlineTitle, navigate, path, queryClient, reportStats, scheduleSave, setContent, setStatus, vault]);

  const handleSaveCopy = useCallback(async () => {
    if (copyBusy) return;
    setCopyBusy(true);
    setSaveError(null);
    try {
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        const copyPath = copyPathFor(path, attempt);
        const copyTitle = noteTitleFromPath(copyPath);
        const copyContent = inlineTitle
          ? withNoteTitle(latestContentRef.current, copyTitle, copyPath)
          : latestContentRef.current;
        try {
          const copy = await createNote(vault, {
            path: copyPath,
            content: copyContent,
          });
          queryClient.setQueryData(['note', vault, copy.path], copy);
          invalidateVaultFiles(queryClient, vault);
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
  }, [copyBusy, inlineTitle, navigate, path, queryClient, vault]);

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
            onClick={() => void saveNowRef.current()}
          >
            retry
          </button>
        </div>
      ) : null}

      {inlineTitle ? (
      <div className="topaz-note-heading">
        <span className="topaz-note-heading-hash" aria-hidden="true">
          #
        </span>
        <input
          ref={titleInputRef}
          className="topaz-note-title"
          aria-label="note title"
          value={title}
          readOnly={renaming}
          spellCheck
          onChange={(event) => handleTitleChange(event.target.value)}
          onBlur={() => {
            const raw = titleRef.current;
            const clean = sanitizeNoteTitle(raw);
            if (
              clean !== currentStemRef.current ||
              raw !== clean ||
              composeForMode(inlineTitle, clean, bodyRef.current) !== savedContentRef.current
            ) {
              void commitTitleRef.current(raw, { restoreFocus: false });
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void commitTitleRef.current(titleRef.current, { restoreFocus: true });
            } else if (event.key === 'Escape') {
              event.preventDefault();
              clearTitleTimer();
              titleRef.current = currentStemRef.current;
              setTitleState(currentStemRef.current);
              const restored = composeForMode(inlineTitle, currentStemRef.current, bodyRef.current);
              latestContentRef.current = restored;
              setNoteDraft(vault, path, restored);
              event.currentTarget.blur();
            }
          }}
        />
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
