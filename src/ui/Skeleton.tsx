import type { CSSProperties } from 'react';
import { cn } from './cn';

export type SkeletonRadius = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'full';

const radii: Record<SkeletonRadius, string> = {
  xs: 'rounded-xs',
  sm: 'rounded-sm',
  md: 'rounded-md',
  lg: 'rounded-lg',
  xl: 'rounded-xl',
  full: 'rounded-full',
};

export interface SkeletonProps {
  width?: CSSProperties['width'];
  height?: CSSProperties['height'];
  /** Match the final element's radius; defaults to 6px. */
  radius?: SkeletonRadius;
  className?: string;
  style?: CSSProperties;
}

/**
 * Loading placeholder with a transform-only sweep. The container carrying it
 * should set `aria-busy`; the skeleton itself is decorative.
 */
export function Skeleton({
  width = '100%',
  height = 12,
  radius = 'sm',
  className,
  style,
}: SkeletonProps) {
  return (
    <div
      aria-hidden
      data-slot="skeleton"
      className={cn('skeleton-sweep bg-skeleton', radii[radius], className)}
      style={{ width, height, ...style }}
    />
  );
}
