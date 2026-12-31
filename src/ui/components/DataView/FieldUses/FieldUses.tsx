import React, { useState } from 'react';
import { ArrowUpRight, ChevronDown, ChevronRight } from 'lucide-react';
import type { FieldUse } from 'src/app/applicationGraph';
import { instanceComponent } from 'src/app/componentSource';
import { useActions, useAppState } from 'src/app/hooks';
import { layoutTreeRoot } from 'src/app/screenLayouts';
import styles from '../styles.css';

function BindingLink({ use }: { use: FieldUse }) {
    const { inspectDataBinding } = useActions();
    const { instanceId, propertyId } = use;
    const target = useAppState(({ currentDocument: document }) => {
        const instance = document.shapes[instanceId];
        if (instance?.type !== 'instance') {
            return null;
        }
        const component = instanceComponent(document, instance);
        const property = component?.props?.find((prop) => prop.id === propertyId);
        const layout = layoutTreeRoot(document, instance.parentFrameId);

        return {
            documentId: document.id,
            page: layout && document.frames[layout].name,
            owner: instance.name || component?.name || instanceId,
            property: property?.label ?? `Unavailable property ${propertyId}`,
            mode: instance.dataList?.mode === 'record' ? 'Selected record' : 'Repeated list'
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
                    {target.owner} · {target.property}
                    <small>{[target.page, target.mode].filter(Boolean).join(' · ')}</small>
                </span>
                <ArrowUpRight aria-hidden size={14} />
            </button>
        )
    );
}

export function FieldUses({ name, uses = [] }: { name: string; uses?: FieldUse[] }) {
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
                    {uses.length === 0 && <span className={styles.muted}>No bindings</span>}
                    {uses.map((use) => (
                        <BindingLink
                            key={JSON.stringify([use.instanceId, use.propertyId])}
                            use={use}
                        />
                    ))}
                </div>
            )}
        </div>
    );
}
