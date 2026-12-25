import type { KeyboardEvent } from 'react';

/** A lazy row loads itself before moving keyboard focus and selection onto its button. */
export const REVEAL_ROW = 'reactor:reveal-explorer-row';
const OUTLINE_ROWS = '[data-explorer-row]:not(:disabled), [data-explorer-placeholder]';

export function focusOutlineRow(row: HTMLElement | null | undefined) {
    if (!row) {
        return;
    }
    row.focus();
    row.scrollIntoView?.({ block: 'nearest' });
    // Moving the focus selects; a row that acts waits for Return.
    if (!row.hasAttribute('data-explorer-action')) {
        row.click();
    }
}

/** Moves the keyboard through the outline's rows, across its sections, as in a Finder sidebar. */
export function handleOutlineKeys(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    const outline = event.currentTarget.closest('[data-explorer-outline]');

    if (!target.matches('[data-explorer-row]') || !outline) {
        return;
    }

    const rows = [...outline.querySelectorAll<HTMLElement>(OUTLINE_ROWS)];
    const at = rows.indexOf(target);
    const item = target.closest<HTMLElement>('[role="treeitem"]');
    const go = (row: HTMLElement | null | undefined) => {
        if (!row) {
            return;
        }
        event.preventDefault();
        if (row.hasAttribute('data-explorer-placeholder')) {
            row.dispatchEvent(new Event(REVEAL_ROW));

            return;
        }
        focusOutlineRow(row);
    };
    const toggle = () =>
        item?.querySelector<HTMLButtonElement>(':scope > div > button[data-open]')?.click();

    switch (event.key) {
        case 'ArrowDown':
            go(rows[at + 1]);
            break;
        case 'ArrowUp':
            go(rows[at - 1]);
            break;
        case 'Home':
            go(rows[0]);
            break;
        case 'End':
            go(rows.at(-1));
            break;
        case 'ArrowRight':
            if (item?.getAttribute('aria-expanded') === 'false') {
                event.preventDefault();
                toggle();
            } else if (item?.getAttribute('aria-expanded') === 'true') {
                go(
                    item.querySelector<HTMLElement>(
                        ':scope > ul [data-explorer-row], :scope > ul [data-explorer-placeholder]'
                    )
                );
            }
            break;
        case 'ArrowLeft':
            if (item?.getAttribute('aria-expanded') === 'true') {
                event.preventDefault();
                toggle();
            } else {
                go(
                    item?.parentElement
                        ?.closest<HTMLElement>('[role="treeitem"]')
                        ?.querySelector<HTMLElement>(':scope > div [data-explorer-row]')
                );
            }
            break;
    }
}
