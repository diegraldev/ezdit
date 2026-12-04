import { useEffect, useRef } from 'react';
import { PreviewAudio } from '@/engine/audio/playback';
import type { Project } from '@/state/schema';
import { transport } from '@/state/transport';

export interface PreviewAudioHookOptions {
  /** Master output level, 0..1. */
  volume?: number;
  /** Surface missing-media or codec warnings in the shell. */
  onWarning?: (message: string) => void;
}

/**
 * Owns one `PreviewAudio` instance for the editor session and keeps it in sync
 * with the document and the plain transport observable.
 *
 * Audio scheduling intentionally bypasses React state: the transport emits at
 * display refresh rate and must not re-render the tree.
 */
export function usePreviewAudio(project: Project, options: PreviewAudioHookOptions = {}): void {
  const engineRef = useRef<PreviewAudio | null>(null);
  const projectRef = useRef(project);
  const warningRef = useRef(options.onWarning);
  const volumeRef = useRef(options.volume);

  projectRef.current = project;
  warningRef.current = options.onWarning;
  volumeRef.current = options.volume;

  useEffect(() => {
    const engine = new PreviewAudio({
      volume: volumeRef.current,
      onWarning: (message) => warningRef.current?.(message),
    });
    engineRef.current = engine;
    engine.setProject(projectRef.current);
    engine.attach(transport);

    return () => {
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setProject(project);
  }, [project]);

  useEffect(() => {
    engineRef.current?.setVolume(options.volume ?? 1);
  }, [options.volume]);
}
