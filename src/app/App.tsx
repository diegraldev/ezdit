import { ToastViewport } from '@/ui';
import { BootSplash } from './BootSplash';
import { EditorShell } from './EditorShell';
import { MediaLibraryProvider } from './media/MediaLibrary';
import { useProjectBoot } from './projects/useProjectBoot';

function AppFrame() {
  const boot = useProjectBoot();
  if (boot === 'loading') return <BootSplash />;
  return <EditorShell />;
}

export function App() {
  return (
    <MediaLibraryProvider>
      <AppFrame />
      <ToastViewport />
    </MediaLibraryProvider>
  );
}
