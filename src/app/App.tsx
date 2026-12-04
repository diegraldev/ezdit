import { EditorPage } from '@/editor/EditorPage';
import { useShortcuts } from './useShortcuts';

export function App() {
  useShortcuts();
  return <EditorPage />;
}
