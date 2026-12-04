import { MonitorCog } from 'lucide-react';
import { formatTimecode } from '@/editor/timeline/timecode';
import { allClips, type Project, projectDuration } from '@/state/schema';
import { InspectorSection, SectionNote } from '../InspectorSection';

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-line bg-black/20 px-2 py-1.5">
      <span className="block text-[9px] uppercase tracking-wider text-faint">{label}</span>
      <span className="mt-0.5 block truncate font-mono text-[10.5px] tabular-nums text-zinc-300">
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
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Resolution" value={`${project.canvas.width}×${project.canvas.height}`} />
        <Stat label="Frame rate" value={`${project.canvas.fps} fps`} />
        <Stat label="Duration" value={formatTimecode(projectDuration(project))} />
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
