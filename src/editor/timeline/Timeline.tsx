import { useEffect, useState } from 'react';
import { useProjectStore } from '@/state/projectStore';
import { projectDuration } from '@/state/schema';
import { transport } from '@/state/transport';
import { Playhead, TimelineRuler, TimelineToolbar } from './TimelineChrome';
import { TrackRow } from './TrackRow';
import { LABEL_WIDTH, RULER_HEIGHT, TRACK_HEIGHT, timelineWidth, xToTime } from './timelineMath';

export function Timeline() {
  const project = useProjectStore((state) => state.project);
  const selectedClipId = useProjectStore((state) => state.selectedClipId);
  const [pixelsPerSecond, setPixelsPerSecond] = useState(70);

  const duration = projectDuration(project);
  const width = timelineWidth(duration, pixelsPerSecond);
  const tracksHeight = project.tracks.reduce((total, track) => total + TRACK_HEIGHT[track.kind], 0);

  useEffect(() => {
    transport.setDuration(duration);
  }, [duration]);

  const seek = (clientX: number, element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    transport.seek(Math.min(xToTime(clientX - rect.left, pixelsPerSecond), duration));
  };

  return (
    <section
      className="flex h-full min-h-0 flex-col border-t border-white/5 bg-[#080c12]"
      data-testid="timeline"
    >
      <TimelineToolbar pixelsPerSecond={pixelsPerSecond} onZoom={setPixelsPerSecond} />
      <div className="relative min-h-0 flex-1 overflow-auto">
        <div className="relative" style={{ width: LABEL_WIDTH + width }}>
          <div className="sticky top-0 z-30 flex h-[30px] border-b border-white/5 bg-[#0a0f16]/95 backdrop-blur">
            <div
              className="sticky left-0 z-40 flex shrink-0 items-center gap-2 border-r border-white/5 bg-[#0a0f16] px-3"
              style={{ width: LABEL_WIDTH }}
            >
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-600">
                Timeline
              </span>
              <span className="rounded bg-white/5 px-1 text-[10px] tabular-nums text-zinc-500">
                {project.tracks.length}
              </span>
            </div>
            <TimelineRuler duration={duration} pixelsPerSecond={pixelsPerSecond} onSeek={seek} />
          </div>

          {project.tracks.map((track) => (
            <TrackRow
              key={track.id}
              track={track}
              pixelsPerSecond={pixelsPerSecond}
              selectedClipId={selectedClipId}
              onSeek={seek}
            />
          ))}

          <Playhead
            pixelsPerSecond={pixelsPerSecond}
            labelWidth={LABEL_WIDTH}
            top={RULER_HEIGHT}
            height={tracksHeight}
          />
        </div>
      </div>
    </section>
  );
}
