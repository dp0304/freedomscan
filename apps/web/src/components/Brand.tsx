import type { CSSProperties } from "react";
import { brandMark } from "@freedomscan/ui/brand";

/**
 * The brand tile: a gradient rounded square (radius 22.5%) with the white scan-frame mark at
 * 65% scale (visual-language.md › Brand). Decorative — the product name sits beside it.
 */
export function BrandTile({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span className={className ? `brand-tile ${className}` : "brand-tile"} style={{ "--size": `${size}px` } as CSSProperties} aria-hidden="true">
      <svg viewBox={brandMark.viewBox} width={size} height={size} fill="none">
        <path
          d={brandMark.path}
          transform={brandMark.tile.markTransform}
          stroke="currentColor"
          strokeWidth={brandMark.tile.markStrokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}

/** The bare mark in the current text colour (for monochrome places). */
export function BrandMark({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox={brandMark.viewBox} width={size} height={size} fill="none" className={className} aria-hidden="true">
      <path d={brandMark.path} stroke="currentColor" strokeWidth={brandMark.strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
