import { Ellipsis } from 'lucide-react';
import React, { CSSProperties, FC } from 'react';
import { useActions, useControls } from 'src/app/hooks';
import { useSelectionMenuPlacement } from 'src/app/selectionHooks';
import { SELECTION_BUTTON_SIZE } from 'src/app/selectionMenu';
import { AiSelectionButton } from './AiSelectionButton';
import type { SelectionOverlay } from 'src/app/selectionOverlays';
import styles from './styles.css';

const WINDOW_MARGIN = 4;
const buttonStyle = { '--selection-button-size': `${SELECTION_BUTTON_SIZE}px` } as CSSProperties;

/** Open the same actions as right-click without hit-testing the artwork under the button. */
export const SelectionMenu: FC<{ overlay: SelectionOverlay | null }> = ({ overlay }) => {
    const { placement, viewport, shown } = useSelectionMenuPlacement(overlay);
    const { contextMenu } = useControls();
    const { displaySelectionMenu } = useActions().ui;

    return (
        <div style={buttonStyle} className={styles.actions}>
            {placement && (
                <div className={styles.selectionMenu} data-shown={shown} style={placement.menu}>
                    <button
                        type="button"
                        aria-label="More selection actions"
                        title="More selection actions"
                        aria-haspopup="menu"
                        aria-expanded={contextMenu.visible && contextMenu.target === 'selection'}
                        onClick={({ currentTarget }) => {
                            currentTarget.focus({ preventScroll: true });
                            const rect = currentTarget.getBoundingClientRect();

                            displaySelectionMenu({ x: rect.right + WINDOW_MARGIN, y: rect.top });
                        }}
                    >
                        <Ellipsis size={16} aria-hidden="true" />
                    </button>
                </div>
            )}
            <AiSelectionButton position={placement?.ai} viewport={viewport} />
        </div>
    );
};
