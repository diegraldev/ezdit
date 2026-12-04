import { useProjectStore } from '@/state/projectStore';
import { projectDuration } from '@/state/schema';
import { BlurPanel } from '../BlurPanel';

/**
 * Project-level redaction lane. The panel is controlled; this section is the
 * only place that binds it to the document and the undo transaction.
 */
export function BlurSection({
  selectedId,
  onSelect,
}: {
  selectedId?: string | null;
  onSelect?: (id: string | null) => void;
} = {}) {
  const project = useProjectStore((state) => state.project);
  const setProjectBlurs = useProjectStore((state) => state.setProjectBlurs);
  const beginTransaction = useProjectStore((state) => state.beginTransaction);
  const commitTransaction = useProjectStore((state) => state.commitTransaction);

  return (
    <BlurPanel
      blocks={project.blurs ?? []}
      duration={projectDuration(project)}
      aspect={project.canvas.width / project.canvas.height}
      selectedId={selectedId}
      onSelect={onSelect}
      onChange={setProjectBlurs}
      onGestureStart={beginTransaction}
      onGestureEnd={commitTransaction}
    />
  );
}
