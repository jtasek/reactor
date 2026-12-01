import React, { FC, MouseEvent, useState } from 'react';
import { documentTagTone, normalizeTags } from 'src/app/documentList';
import styles from './tags.css';

interface Props {
    tags: string[];
    tagTones: Readonly<Record<string, string>>;
    onFilter?: (tag: string) => void;
}

const COLLAPSED_TAG_COUNT = 2;

export const DocumentTags: FC<Props> = ({ tags, tagTones, onFilter }) => {
    const [expanded, setExpanded] = useState(false);
    const uniqueTags = normalizeTags(tags);
    const visibleTags = expanded ? uniqueTags : uniqueTags.slice(0, COLLAPSED_TAG_COUNT);
    const hiddenCount = uniqueTags.length - COLLAPSED_TAG_COUNT;
    const toggleExpanded = () => setExpanded(!expanded);
    const filterTag = (event: MouseEvent<HTMLButtonElement>) =>
        onFilter?.(event.currentTarget.value);

    return (
        <div className={styles.tags}>
            {visibleTags.map((tag) =>
                onFilter ? (
                    <button
                        key={tag}
                        type="button"
                        className={styles.pill}
                        data-tone={documentTagTone(tag, tagTones)}
                        title={`Filter by ${tag}`}
                        value={tag}
                        onClick={filterTag}
                    >
                        {tag}
                    </button>
                ) : (
                    <span
                        key={tag}
                        className={styles.pill}
                        data-tone={documentTagTone(tag, tagTones)}
                    >
                        {tag}
                    </span>
                )
            )}
            {hiddenCount > 0 && (
                <button
                    type="button"
                    className={styles.more}
                    aria-expanded={expanded}
                    onClick={toggleExpanded}
                >
                    {expanded ? 'Less' : `+${hiddenCount}`}
                </button>
            )}
        </div>
    );
};
