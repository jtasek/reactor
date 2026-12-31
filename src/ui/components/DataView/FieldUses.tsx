import React, { useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronRight } from 'lucide-react';
import type { FieldUse, InstanceFieldUse } from 'src/app/applicationGraph';
import { instanceComponent } from 'src/app/componentSource';
import { useActions, useAppState } from 'src/app/hooks';
import { layoutTreeRoot } from 'src/app/screenLayouts';
import type { RecordFieldAction } from 'src/app/types';
import styles from './styles.css';

const WRITE_LABELS: Record<RecordFieldAction['change'], string> = {
    toggle: 'Toggle',
    set: 'Set',
    add: 'Add',
    reset: 'Reset'
};

function InstanceUseLink({ use }: { use: InstanceFieldUse }) {
    const { inspectDataBinding } = useActions();
    const target = useAppState(({ currentDocument: document }) => {
        const instance = document.shapes[use.instanceId];
        if (instance?.type !== 'instance') {
            return null;
        }
        const component = instanceComponent(document, instance);
        const layout = layoutTreeRoot(document, instance.parentFrameId);
        const page = layout && document.frames[layout]?.name;
        const owner = instance.name || component?.name || use.instanceId;

        if (use.kind === 'read') {
            const property = component?.props?.find((prop) => prop.id === use.propertyId);
            const mode = instance.dataList?.mode === 'record' ? 'Selected record' : 'Repeated list';

            return {
                documentId: document.id,
                title: `${owner} · ${property?.label ?? `Unavailable property ${use.propertyId}`}`,
                meta: ['Reads', page, mode].filter(Boolean).join(' · ')
            };
        }

        return {
            documentId: document.id,
            title: `${owner} · ${WRITE_LABELS[use.change]}`,
            meta: ['Writes', use.inherited ? 'Inherited' : 'Override', page]
                .filter(Boolean)
                .join(' · ')
        };
    });

    return (
        target && (
            <button
                type="button"
                className={styles.useLink}
                onClick={() => inspectDataBinding({ documentId: target.documentId, ...use })}
            >
                <span>
                    {target.title}
                    <small>{target.meta}</small>
                </span>
                <ArrowUpRight aria-hidden size={14} />
            </button>
        )
    );
}

function RuleUseLink({
    use,
    onInspectRule
}: {
    use: Extract<FieldUse, { kind: 'rule' }>;
    onInspectRule: (entityId: string, ruleId: string) => void;
}) {
    const rule = useAppState(({ currentDocument: document }) => {
        const stored = document.dataRules[use.ruleId];

        return stored ? { message: stored.message } : null;
    });

    return (
        rule && (
            <button
                type="button"
                className={styles.useLink}
                onClick={() => onInspectRule(use.entityId, use.ruleId)}
            >
                <span>
                    {rule.message}
                    <small>
                        {use.messageOnly ? 'Validation rule · Message target' : 'Validation rule'}
                    </small>
                </span>
                <ArrowUpRight aria-hidden size={14} />
            </button>
        )
    );
}

function fieldUseKey(use: FieldUse) {
    if (use.kind === 'read') {
        return `read:${use.instanceId}:${use.propertyId}`;
    }
    if (use.kind === 'write') {
        return `write:${use.instanceId}:${use.fieldId}`;
    }

    return `rule:${use.ruleId}`;
}

export function FieldUses({
    name,
    uses = [],
    onInspectRule
}: {
    name: string;
    uses?: FieldUse[];
    onInspectRule: (entityId: string, ruleId: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const Chevron = open ? ChevronDown : ChevronRight;

    return (
        <div className={styles.uses}>
            <button
                type="button"
                aria-label={`${open ? 'Hide' : 'Show'} uses for ${name} (${uses.length})`}
                aria-expanded={open}
                onClick={() => setOpen(!open)}
            >
                <Chevron aria-hidden size={14} />
                {open ? 'Hide uses' : 'Show uses'}
                <span className={styles.count}>{uses.length}</span>
            </button>
            {open && (
                <div role="group" aria-label={`Uses of ${name}`}>
                    {uses.length === 0 && <span className={styles.muted}>No uses</span>}
                    {uses.map((use) =>
                        use.kind === 'rule' ? (
                            <RuleUseLink
                                key={fieldUseKey(use)}
                                use={use}
                                onInspectRule={onInspectRule}
                            />
                        ) : (
                            <InstanceUseLink key={fieldUseKey(use)} use={use} />
                        )
                    )}
                </div>
            )}
        </div>
    );
}
