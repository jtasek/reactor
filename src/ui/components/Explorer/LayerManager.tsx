import React, { FC, useEffect, useRef } from 'react';
import { LayersPlus, PenTool, Trash2 } from 'lucide-react';
import { useActions, useActiveLayerId, useAppState } from 'src/app/hooks';
import { hideAction, lockAction } from '../ItemMenu';
import { Icon } from '../Icon';
import styles from './styles.css';

const DEFAULT_LAYER_COLOR = '#808080';

const LayerRow: FC<{ layerId: string }> = ({ layerId }) => {
    const layer = useAppState((state) => state.currentDocument.layers[layerId]);
    const documentLocked = useAppState((state) => state.currentDocument.locked);
    const activeLayerId = useActiveLayerId();
    const { updateLayer, toggleLayerVisible, toggleLayerLocked, removeLayer, setActiveLayer } =
        useActions();

    if (!layer) {
        return null;
    }

    const active = activeLayerId === layerId;
    const opacityPercent = Math.round((layer.opacity ?? 1) * 100);
    const actions = [
        hideAction(!layer.visible, () => toggleLayerVisible(layerId)),
        lockAction(layer.locked, () => toggleLayerLocked(layerId))
    ];

    return (
        <li className={styles.layerRow}>
            <input
                type="color"
                className={styles.layerColor}
                aria-label={`Color of ${layer.name}`}
                title={`Color of ${layer.name}`}
                value={layer.color ?? DEFAULT_LAYER_COLOR}
                disabled={documentLocked}
                onChange={(event) => updateLayer({ id: layerId, color: event.target.value })}
            />
            <input
                className={styles.layerName}
                data-layer-name
                aria-label={`Name of ${layer.name}`}
                defaultValue={layer.name}
                key={layer.name}
                disabled={documentLocked}
                onBlur={(event) => {
                    const name = event.target.value.trim();

                    if (name && name !== layer.name) {
                        updateLayer({ id: layerId, name });
                    } else {
                        event.target.value = layer.name;
                    }
                }}
                onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter') {
                        event.currentTarget.blur();
                    }
                }}
            />
            <input
                type="number"
                className={styles.layerOpacity}
                aria-label={`Opacity of ${layer.name}`}
                title={`Opacity of ${layer.name} (%)`}
                min={0}
                max={100}
                step={5}
                defaultValue={opacityPercent}
                key={`opacity-${opacityPercent}`}
                disabled={documentLocked}
                onBlur={(event) => {
                    const trimmed = event.target.value.trim();
                    const parsed = trimmed === '' ? Number.NaN : Number(trimmed);

                    if (!Number.isFinite(parsed)) {
                        event.target.value = String(opacityPercent);

                        return;
                    }
                    const clamped = Math.min(100, Math.max(0, Math.round(parsed)));

                    event.target.value = String(clamped);
                    if (clamped !== opacityPercent) {
                        updateLayer({
                            id: layerId,
                            opacity: clamped >= 100 ? undefined : clamped / 100
                        });
                    }
                }}
                onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === 'Enter') {
                        event.currentTarget.blur();
                    }
                }}
            />
            <button
                type="button"
                className={styles.layerButton}
                data-active={active}
                title={active ? `Active layer: ${layer.name}` : `Draw on ${layer.name}`}
                aria-label={`Draw on ${layer.name}`}
                aria-pressed={active}
                disabled={(!active && layer.locked) || documentLocked}
                onClick={() => setActiveLayer(active ? null : layerId)}
            >
                <Icon icon={{ component: PenTool, size: 14 }} />
            </button>
            {actions.map((action) => (
                <button
                    key={action.id}
                    type="button"
                    className={styles.layerButton}
                    title={`${action.label} ${layer.name}`}
                    aria-label={`${action.label} ${layer.name}`}
                    aria-pressed={action.pressed}
                    onClick={action.onRun}
                >
                    <Icon icon={{ ...action.icon, size: 14 }} />
                </button>
            ))}
            <button
                type="button"
                className={styles.layerButton}
                title={`Delete ${layer.name}`}
                aria-label={`Delete ${layer.name}`}
                disabled={layer.locked || documentLocked}
                onClick={(event) => {
                    // The focus moves to the next layer, or New layer, before this row goes.
                    const row = event.currentTarget.closest('li');
                    const next =
                        (
                            row?.nextElementSibling ?? row?.previousElementSibling
                        )?.querySelector<HTMLElement>('[data-layer-name]') ??
                        event.currentTarget
                            .closest('[role="dialog"]')
                            ?.querySelector<HTMLElement>('[data-new-layer]');

                    next?.focus();
                    removeLayer(layerId);
                }}
            >
                <Icon icon={{ component: Trash2, size: 14 }} />
            </button>
        </li>
    );
};

/**
 * Global layers, renamed, hidden, locked, added and deleted in one place; the outline
 * itself lists objects where they are, and only filters by layer.
 */
export const LayerManager: FC<{ onClose: () => void }> = ({ onClose }) => {
    const layersIds = useAppState((state) => state.currentDocument.layersIds);
    const documentLocked = useAppState((state) => state.currentDocument.locked);
    const { addLayer } = useActions();
    const sheet = useRef<HTMLDivElement>(null);

    useEffect(() => {
        sheet.current?.querySelector<HTMLElement>('[data-layer-name], button')?.focus();
    }, []);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape' && sheet.current?.contains(event.target as Node)) {
                event.preventDefault();
                event.stopPropagation();
                onClose();
            }
        };

        window.addEventListener('keydown', handleKeyDown, true);

        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [onClose]);

    return (
        <div ref={sheet} className={styles.layerManager} role="dialog" aria-label="Layers">
            <div className={styles.layerManagerTitle}>
                <span>Layers</span>
                <button type="button" className={styles.done} onClick={onClose}>
                    Done
                </button>
            </div>
            <p className={styles.layerHint}>Layers group objects across all pages.</p>
            {layersIds.length > 0 && (
                <ul>
                    {layersIds.map((id) => (
                        <LayerRow key={id} layerId={id} />
                    ))}
                </ul>
            )}
            <button
                type="button"
                className={styles.newLayer}
                data-new-layer
                disabled={documentLocked}
                onClick={() => addLayer({})}
            >
                <Icon icon={{ component: LayersPlus, size: 14 }} />
                New layer
            </button>
        </div>
    );
};
