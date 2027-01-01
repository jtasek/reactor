import { Minus, Plus } from 'lucide-react';
import React, { type FC } from 'react';
import type { AffectedBinding } from 'src/ai/preview';
import styles from './styles.css';

const BINDING_ICON = { size: 12, strokeWidth: 2.25, 'aria-hidden': true } as const;

function describeBinding(binding: AffectedBinding): string {
    const subject = binding.property ? `${binding.control} · ${binding.property}` : binding.control;

    if (binding.change === 'added') {
        return `${subject}: ${binding.target}`;
    }
    if (binding.change === 'removed') {
        return `${subject}: removed ${binding.previous}`;
    }

    return `${subject}: ${binding.previous} → ${binding.target}`;
}

/** Lists data read and write bindings added, changed or removed by a proposal. */
export const AffectedBindings: FC<{ bindings: readonly AffectedBinding[] }> = ({ bindings }) => {
    if (bindings.length === 0) {
        return null;
    }

    return (
        <figure className={styles.preview} aria-label="Affected bindings">
            <figcaption>
                <strong>
                    Affected {bindings.length === 1 ? 'binding' : `bindings (${bindings.length})`}
                </strong>
            </figcaption>
            <ul className={styles.operations}>
                {bindings.map((binding, index) => {
                    const kind =
                        binding.change === 'added'
                            ? 'add'
                            : binding.change === 'removed'
                              ? 'delete'
                              : 'change';

                    return (
                        <li
                            key={`${binding.kind}:${binding.controlId}:${binding.property ?? ''}:${index}`}
                        >
                            <span className={styles.operationKind} data-kind={kind}>
                                {kind === 'add' ? (
                                    <Plus {...BINDING_ICON} />
                                ) : kind === 'delete' ? (
                                    <Minus {...BINDING_ICON} />
                                ) : (
                                    <span className={styles.changeDot} />
                                )}
                            </span>
                            <span>{describeBinding(binding)}</span>
                        </li>
                    );
                })}
            </ul>
        </figure>
    );
};
