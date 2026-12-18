import type { CSSProperties } from 'react';

export const EDGE_ZONE_HEIGHT_PX = 56;
export const STATUS_BAR_HEIGHT_PX = 25;
export const APPLICATION_BAR_SPACE_PX = 64;
export const COMMAND_BAR_SPACE_PX = 76;
export const TOOL_BAR_SPACE_PX = 56;

export const STATUS_BAR_STYLE = {
    '--dock-bottom-inset': `${STATUS_BAR_HEIGHT_PX}px`
} as CSSProperties;

// Keep the visible zones and pointer hit testing on the same dimensions.
export const DOCK_GEOMETRY_STYLE = {
    '--application-bar-space': `${APPLICATION_BAR_SPACE_PX}px`,
    '--command-bar-space': `${COMMAND_BAR_SPACE_PX}px`,
    '--tool-bar-space': `${TOOL_BAR_SPACE_PX}px`,
    '--dock-side-width': 'min(var(--control-width), 35vw)',
    '--dock-edge-height': `${EDGE_ZONE_HEIGHT_PX}px`,
    ...STATUS_BAR_STYLE
} as CSSProperties;
