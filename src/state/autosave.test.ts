import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAutosave, type SaveStatus } from './autosave';
import { createDemoProject, type Project } from './schema';

function named(name: string): Project {
  return { ...createDemoProject(), name };
}

describe('createAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces repeated edits and saves the newest snapshot', async () => {
    const saved: string[] = [];
    const autosave = createAutosave({
      delayMs: 100,
      save: async (project) => {
        saved.push(project.name);
      },
    });

    autosave.schedule(named('first'));
    autosave.schedule(named('second'));
    expect(autosave.pending).toBe(true);

    await vi.advanceTimersByTimeAsync(99);
    expect(saved).toEqual([]);

    await vi.advanceTimersByTimeAsync(1);
    await autosave.flush();
    expect(saved).toEqual(['second']);
    expect(autosave.pending).toBe(false);
  });

  it('flushes immediately and cancels the pending timer', async () => {
    const saved: string[] = [];
    const autosave = createAutosave({
      delayMs: 100,
      save: async (project) => {
        saved.push(project.name);
      },
    });

    autosave.schedule(named('now'));
    await autosave.flush();
    expect(saved).toEqual(['now']);

    await vi.advanceTimersByTimeAsync(200);
    expect(saved).toHaveLength(1);
  });

  it('reports saving and saved status', async () => {
    const statuses: SaveStatus[] = [];
    const autosave = createAutosave({
      delayMs: 10,
      save: async () => undefined,
      onStatus: (status) => statuses.push(status),
    });

    autosave.schedule(named('status'));
    await vi.advanceTimersByTimeAsync(10);
    await autosave.flush();
    expect(statuses).toEqual(['saving', 'saved']);
  });

  it('reports failures without rejecting flush', async () => {
    const events: Array<[SaveStatus, string | undefined]> = [];
    const autosave = createAutosave({
      delayMs: 10,
      save: async () => {
        throw new Error('Quota exceeded');
      },
      onStatus: (status, error) => events.push([status, error]),
    });

    autosave.schedule(named('bad'));
    await autosave.flush();
    expect(events.at(-1)).toEqual(['error', 'Quota exceeded']);
  });

  it('serialises writes so an older snapshot cannot overwrite a newer one', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const saved: string[] = [];
    const autosave = createAutosave({
      delayMs: 10,
      save: async (project) => {
        saved.push(project.name);
        if (project.name === 'one') await gate;
      },
    });

    autosave.schedule(named('one'));
    const first = autosave.flush();
    autosave.schedule(named('two'));
    const second = autosave.flush();

    await Promise.resolve();
    await Promise.resolve();
    expect(saved).toEqual(['one']);

    release();
    await Promise.all([first, second]);
    expect(saved).toEqual(['one', 'two']);
  });

  it('cancels and disposes without writing', async () => {
    const saved: string[] = [];
    const autosave = createAutosave({
      delayMs: 10,
      save: async () => {
        saved.push('saved');
      },
    });

    autosave.schedule(named('cancel'));
    autosave.cancel();
    await vi.advanceTimersByTimeAsync(50);
    expect(saved).toEqual([]);

    autosave.schedule(named('dispose'));
    autosave.dispose();
    await vi.advanceTimersByTimeAsync(50);
    expect(saved).toEqual([]);
  });
});
