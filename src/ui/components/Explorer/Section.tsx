import React, { FC, useId, useState } from 'react';
import { handleOutlineKeys } from './outlineKeys';
import styles from './styles.css';
import { Dragged, acceptsDragged, readDragged } from './ExplorerItem';

/** A titled part of the outline: Pages, Canvas or Components. */
export const Section: FC<{
    title: string;
    onDrop?: (dragged: Dragged) => void;
    children: React.ReactNode;
}> = ({ title, onDrop, children }) => {
    const [dropTarget, setDropTarget] = useState(false);
    const id = useId();

    return (
        <section className={styles.section} aria-labelledby={id}>
            <h3
                id={id}
                className={[styles.sectionTitle, dropTarget && styles.dropTarget]
                    .filter(Boolean)
                    .join(' ')}
                onDragOver={(event) => {
                    if (onDrop && acceptsDragged(event)) {
                        event.preventDefault();
                        setDropTarget(true);
                    }
                }}
                onDragLeave={() => setDropTarget(false)}
                onDrop={(event) => {
                    const dropped = onDrop && acceptsDragged(event) ? readDragged(event) : null;

                    setDropTarget(false);
                    if (dropped) {
                        event.preventDefault();
                        onDrop?.(dropped);
                    }
                }}
            >
                {title}
            </h3>
            <ul role="tree" aria-labelledby={id} onKeyDown={handleOutlineKeys}>
                {children}
            </ul>
        </section>
    );
};
