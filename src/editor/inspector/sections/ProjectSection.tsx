import { MonitorCog } from 'lucide-react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { allClips, type Project, projectDuration } from '@/state/schema';
import { InspectorSection, SectionNote } from '../InspectorSection';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-sm border border-line bg-sunken px-2 py-1.5">
      <span className="block text-[10px] font-semibold uppercase leading-3 tracking-[0.08em] text-faint">
        {label}
      </span>
      <span className="mt-1 block truncate font-mono text-[10.5px] leading-3 tabular-nums text-ink">
        {value}
      </span>
    </div>
  );
}

export function ProjectSection({ project }: { project: Project }) {
  const clips = allClips(project);
  const videoTracks = project.tracks.filter((track) => track.kind === 'video').length;

  return (
    <InspectorSection title="Canvas" icon={MonitorCog}>
      <div className="grid grid-cols-2 gap-1.5">
        <Stat label="Resolution" value={`${project.canvas.width}×${project.canvas.height}`} />
        <Stat label="Frame rate" value={`${project.canvas.fps} fps`} />
        <Stat
          label="Duration"
          value={
            clips.length === 0
              ? '00:00:00:00'
              : formatTimecode(projectDuration(project), project.canvas.fps)
          }
        />
        <Stat
          label="Tracks"
          value={`${videoTracks} video · ${project.tracks.length - videoTracks} audio`}
        />
        <Stat label="Clips" value={String(clips.length)} />
        <Stat label="Captions" value={String(project.captions.length)} />
      </div>
      <SectionNote badge="local">
        Every frame is composited on this device. Media is stored in the browser and never uploaded.
      </SectionNote>
    </InspectorSection>
  );
}
