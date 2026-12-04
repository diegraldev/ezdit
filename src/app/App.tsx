import { ToastViewport } from '@/ui';
import { EditorShell } from './EditorShell';
import { MediaLibraryProvider } from './media/MediaLibrary';

export function App() {
  return (
    <MediaLibraryProvider>
      <EditorShell />
      <ToastViewport />
    </MediaLibraryProvider>
  );
}
