/**
 * Backwards-compatible entry point. The telemetry parser and the storage-backed lookup now live in
 * `@/storage/telemetry` so preview, export and the inspector can share one implementation.
 */

export * from '@/storage/telemetry';
