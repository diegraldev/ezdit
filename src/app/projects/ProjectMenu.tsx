import { Check, ChevronDown, Copy, FileVideo2, Loader2, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import { timelineSelection } from '@/editor/timeline';
import {
  createProject,
  deleteProject,
  duplicateProject,
  listProjects,
  openProject,
  type ProjectSummary,
  renameProject,
} from '@/state/library';
import { flushProjectAutosave, useProjectStore } from '@/state/projectStore';
import { DEMO_PROJECT_ID } from '@/state/schema';
import { transport } from '@/state/transport';
import { Badge, Button, cn, Input, Popover } from '@/ui';
import { toast } from '@/ui/toast';
import { rememberProject } from './boot';
import { formatProjectUpdated } from './format';

type BusyAction = 'new' | 'duplicate' | 'delete' | 'rename' | `open:${string}` | 'list' | null;

function describe(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message;
  return 'Local storage did not answer.';
}

function resetPlayback(): void {
  transport.pause();
  transport.seek(0);
  useProjectStore.getState().selectClip(null);
  timelineSelection.set(null);
}

const ROW =
  'flex w-full items-center gap-2 rounded-xs px-2 py-1.5 text-left outline-none transition-colors duration-[140ms] hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-panel-raised disabled:pointer-events-none disabled:opacity-40';

/**
 * The project breadcrumb opens the only durable surface: rename, create,
 * duplicate, delete and switch documents. Autosave is flushed before a switch
 * so the debounce never loses the edit the user just made.
 */
export function ProjectMenu() {
  const project = useProjectStore((state) => state.project);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(project.name);
  const [recent, setRecent] = useState<ProjectSummary[]>([]);
  const [busy, setBusy] = useState<BusyAction>(null);
  const [confirming, setConfirming] = useState(false);
  const nameId = `project-name-${useId()}`;

  useEffect(() => {
    setDraft(project.name);
  }, [project.name]);

  useEffect(() => {
    if (!confirming) return;
    const timer = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirming]);

  const refresh = useCallback(async () => {
    setBusy('list');
    try {
      setRecent(await listProjects());
    } catch (cause) {
      toast.error('Could not read your projects', describe(cause));
    } finally {
      setBusy(null);
    }
  }, []);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      setConfirming(false);
      void refresh();
    }
  };

  const run = async (action: BusyAction, errorTitle: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(action);
    try {
      await flushProjectAutosave();
      await work();
    } catch (cause) {
      toast.error(errorTitle, describe(cause));
    } finally {
      setBusy(null);
    }
  };

  const commitName = async () => {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === project.name) {
      setDraft(project.name);
      return;
    }
    await run('rename', 'Could not rename this project', async () => {
      const next = await renameProject(project.id, trimmed);
      if (!next) throw new Error('That project is no longer in local storage.');
      setDraft(next.name);
      setRecent(await listProjects());
    });
  };

  const openProjectById = async (id: string) => {
    if (id === project.id) {
      setOpen(false);
      return;
    }
    await run(`open:${id}`, 'Could not open that project', async () => {
      await openProject(id);
      rememberProject(id);
      resetPlayback();
      setOpen(false);
    });
  };

  const currentInList = recent.some((item) => item.id === project.id);
  const rows = currentInList
    ? recent
    : [
        {
          id: project.id,
          name: project.name,
          createdAt: project.createdAt,
          updatedAt: project.updatedAt,
        },
        ...recent,
      ];

  return (
    <Popover
      label="Project menu"
      placement="bottom-start"
      open={open}
      onOpenChange={onOpenChange}
      className="w-[min(92vw,336px)] p-0"
      trigger={(triggerProps) => (
        <button
          {...triggerProps}
          type="button"
          aria-label={`Project: ${project.name}`}
          title="Project menu"
          className="group -ml-1 flex min-w-0 items-center gap-1 rounded-xs px-1.5 py-1 text-left outline-none transition-colors duration-[140ms] hover:bg-raised focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-panel"
        >
          <span className="max-w-[108px] truncate text-[12.5px] font-medium text-ink sm:max-w-[220px]">
            {project.name}
          </span>
          <ChevronDown
            className={cn(
              'size-3 shrink-0 text-ghost transition-transform duration-[140ms] group-hover:text-muted',
              triggerProps['aria-expanded'] && 'rotate-180',
            )}
            aria-hidden
          />
        </button>
      )}
    >
      {(close) => (
        <div className="flex max-h-[min(78vh,600px)] flex-col">
          <header className="flex items-center gap-2.5 border-b border-line px-3 py-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-sm border border-line-strong bg-panel text-muted">
              <FileVideo2 className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
                Project
              </p>
              <p className="truncate text-[12px] font-medium leading-4 text-ink">{project.name}</p>
            </div>
            {project.id === DEMO_PROJECT_ID ? <Badge>Sample</Badge> : null}
          </header>

          <div className="space-y-1.5 border-b border-line px-3 py-2.5">
            <label
              htmlFor={nameId}
              className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint"
            >
              Project name
            </label>
            <div className="flex items-center gap-1.5">
              <Input
                id={nameId}
                inputSize="sm"
                value={draft}
                spellCheck={false}
                onChange={(event) => setDraft(event.currentTarget.value)}
                onBlur={() => void commitName()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void commitName();
                  }
                  if (event.key === 'Escape') setDraft(project.name);
                }}
              />
              <Button
                size="sm"
                variant="secondary"
                loading={busy === 'rename'}
                disabled={!draft.trim() || draft.trim() === project.name || busy !== null}
                onClick={() => void commitName()}
              >
                Rename
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 border-b border-line px-3 py-2.5">
            <Button
              size="sm"
              variant="secondary"
              leading={<Plus className="size-3.5" />}
              loading={busy === 'new'}
              disabled={busy !== null}
              onClick={() =>
                void run('new', 'Could not create a project', async () => {
                  const next = await createProject();
                  rememberProject(next.id);
                  resetPlayback();
                  setOpen(false);
                })
              }
            >
              New project
            </Button>
            <Button
              size="sm"
              variant="ghost"
              leading={<Copy className="size-3.5" />}
              loading={busy === 'duplicate'}
              disabled={busy !== null}
              onClick={() =>
                void run('duplicate', 'Could not duplicate this project', async () => {
                  const copy = await duplicateProject(project.id);
                  if (!copy) throw new Error('The original project is no longer in local storage.');
                  await openProject(copy.id);
                  rememberProject(copy.id);
                  resetPlayback();
                  setOpen(false);
                  toast.success('Project duplicated', copy.name);
                })
              }
            >
              Duplicate
            </Button>
          </div>

          <section className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            <div className="flex items-center justify-between px-1 pb-1">
              <h3 className="text-[10px] font-semibold uppercase tracking-[0.08em] text-faint">
                Recent projects
              </h3>
              {busy === 'list' ? (
                <Loader2 className="size-3 animate-spin text-faint" aria-label="Loading projects" />
              ) : (
                <span className="font-mono text-[10px] tabular-nums text-ghost">{rows.length}</span>
              )}
            </div>
            {rows.length === 0 ? (
              <p className="px-2 py-3 text-[10.5px] leading-4 text-faint">
                No saved projects yet. Create one to start editing.
              </p>
            ) : (
              <ul className="space-y-0.5">
                {rows.map((item) => {
                  const current = item.id === project.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-current={current ? 'true' : undefined}
                        aria-label={`Open ${item.name}`}
                        disabled={busy !== null}
                        onClick={() => void openProjectById(item.id)}
                        className={cn(ROW, current && 'bg-raised')}
                      >
                        <span
                          className={cn(
                            'grid size-5 shrink-0 place-items-center rounded-xs border',
                            current
                              ? 'border-accent/30 bg-accent-soft text-accent'
                              : 'border-line bg-surface text-faint',
                          )}
                        >
                          <FileVideo2 className="size-2.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11.5px] font-medium leading-4 text-ink">
                            {item.name}
                          </span>
                          <span className="block truncate text-[10px] leading-3 text-faint">
                            {item.id === DEMO_PROJECT_ID
                              ? 'Sample project'
                              : formatProjectUpdated(item.updatedAt)}
                          </span>
                        </span>
                        {current ? (
                          <Check className="size-3 shrink-0 text-accent" aria-hidden />
                        ) : busy === `open:${item.id}` ? (
                          <Loader2 className="size-3 shrink-0 animate-spin text-faint" />
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <footer className="flex items-center gap-2 border-t border-line px-3 py-2">
            {confirming ? (
              <>
                <span className="min-w-0 flex-1 text-[10px] leading-3 text-faint">
                  Delete this project? This cannot be undone.
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => setConfirming(false)}
                >
                  Keep
                </Button>
                <Button
                  size="xs"
                  variant="danger"
                  loading={busy === 'delete'}
                  disabled={busy !== null}
                  onClick={() =>
                    void run('delete', 'Could not delete this project', async () => {
                      await deleteProject(project.id);
                      resetPlayback();
                      setOpen(false);
                      toast.info('Project deleted', 'Removed from this browser.');
                    })
                  }
                >
                  Delete
                </Button>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 truncate text-[10px] leading-3 text-faint">
                  Saved on this device only
                </span>
                <Button
                  size="xs"
                  variant="ghost"
                  leading={<Trash2 className="size-3" />}
                  disabled={busy !== null}
                  onClick={() => setConfirming(true)}
                  className="text-faint hover:text-danger-ink"
                >
                  Delete
                </Button>
                <Button size="xs" variant="ghost" onClick={close}>
                  Close
                </Button>
              </>
            )}
          </footer>
        </div>
      )}
    </Popover>
  );
}
