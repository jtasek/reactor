import type { SelectionOverlay } from 'src/app/selectionOverlays';
import React, { FC } from 'react';
import { useAppState } from 'src/app/hooks';
import { selectionIdentity } from '../selectionIdentity';
import styles from './styles.css';

const BADGE_OFFSET = 22;
/** The rotate handle stands on the middle of the top edge; the name ends before it. */
const HANDLE_CLEARANCE = 12;
const MIN_WIDTH = 20;
const MAX_WIDTH = 180;

/** The selected object's name stays visible even when its action menu is hidden. */
export const SelectionBadge: FC<{ overlay: SelectionOverlay | null }> = ({ overlay }) => {
    const selection = useAppState((state) => {
        if (!overlay) {
            return null;
        }
        const identity = selectionIdentity(state.currentDocument);

        if (!identity || (identity.type !== 'component' && identity.type !== 'instance')) {
            return null;
        }

        return {
            identity: { ...identity, extent: overlay.extent },
            camera: state.currentDocument.camera
        };
    });

    if (!selection) {
        return null;
    }

    const { identity, camera } = selection;

    const top = identity.extent ? identity.extent.topLeft.y * camera.scale + camera.position.y : 0;
    const bottom = identity.extent
        ? identity.extent.bottomRight.y * camera.scale + camera.position.y
        : 0;
    const left = identity.extent
        ? identity.extent.topLeft.x * camera.scale + camera.position.x
        : 12;
    const right = identity.extent
        ? identity.extent.bottomRight.x * camera.scale + camera.position.x
        : Infinity;
    const maxWidth = Math.min(MAX_WIDTH, (right - left) / 2 - HANDLE_CLEARANCE);

    if (maxWidth < MIN_WIDTH) {
        return null;
    }
    let badgeTop = 12;

    if (identity.extent) {
        badgeTop =
            top >= BADGE_OFFSET
                ? top - BADGE_OFFSET
                : Math.min(bottom + 6, window.innerHeight - BADGE_OFFSET);
    }

    return (
        <div
            className={styles.selectionBadge}
            data-selection-badge
            data-object-type={identity.type}
            style={{
                left: Math.max(4, Math.min(left, window.innerWidth - MAX_WIDTH)),
                maxWidth,
                top: badgeTop
            }}
            title={identity.name}
        >
            <span>{identity.name}</span>
        </div>
    );
};
