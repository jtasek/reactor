import React, { type FC, useSyncExternalStore } from 'react';
import { useAppState } from 'src/app/hooks';
import { presence } from 'src/app/services/presence';
import styles from './styles.css';

const initials = (name: string) =>
    name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => [...part][0]?.toUpperCase() ?? '')
        .join('');

/** Everyone else with this document open, each in the color of their pointer. */
export const People: FC = () => {
    const documentId = useAppState((state) => state.currentDocumentId);
    // A string, so a pointer that moves draws nothing again.
    const key = useSyncExternalStore(presence.subscribe, () =>
        JSON.stringify([
            ...new Map(
                presence
                    .peers(documentId)
                    .map(({ userId, name, color }) => [userId, { name, color }])
            ).values()
        ])
    );
    const people: { name: string; color: string }[] = JSON.parse(key);

    if (people.length === 0) {
        return null;
    }

    return (
        <span
            className={styles.people}
            role="img"
            aria-label={`Also here: ${people.map(({ name }) => name).join(', ')}`}
        >
            {people.map(({ name, color }, index) => (
                <span key={index} style={{ background: color }} title={name}>
                    {initials(name)}
                </span>
            ))}
        </span>
    );
};
