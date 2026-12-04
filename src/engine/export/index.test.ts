import { describe, expect, it } from 'vitest';
import * as api from './index';

describe('export public surface', () => {
  it('exposes the dialog and pipeline entry points', () => {
    expect(api.detectExportCapabilities).toBeTypeOf('function');
    expect(api.planExport).toBeTypeOf('function');
    expect(api.exportProject).toBeTypeOf('function');
    expect(api.createExportSink).toBeTypeOf('function');
    expect(api.downloadExport).toBeTypeOf('function');
    expect(api.ExportError).toBeTypeOf('function');
  });
});
