import { Search } from 'lucide-react';
import React, { FC } from 'react';
import styles from './styles.css';

export interface Props {
    filter?: string;
    label?: string;
    onSearch: (value: string) => void;
}

export const SearchBox: FC<Props> = ({ filter, label = 'Search shapes', onSearch }) => (
    <div className={styles.searchBox}>
        <Search className={styles.icon} size={14} strokeWidth={1.5} aria-hidden="true" />
        <input
            id="q"
            name="q"
            autoComplete="off"
            type="search"
            placeholder={label}
            aria-label={label}
            value={filter}
            onChange={(e) => {
                e.preventDefault();
                onSearch(e.target.value);
            }}
            onKeyDown={(e) => {
                // Escape clears a search, and leaves the field to the editor when empty.
                if (e.key === 'Escape' && filter) {
                    e.preventDefault();
                    e.stopPropagation();
                    onSearch('');
                }
            }}
        />
    </div>
);
