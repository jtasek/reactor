import { ChevronDown, Minus, Plus } from 'lucide-react';
import React, { type CSSProperties, type FC, type ReactNode, useId, useRef } from 'react';
import { Slider } from '../Slider';
import styles from './styles.css';

const DEFAULT_PRESETS = [0.25, 0.5, 1, 2];

export interface ZoomControlProps {
    label: string;
    scale: number;
    min: number;
    max: number;
    presets?: readonly number[];
    fitDisabled?: boolean;
    style?: CSSProperties;
    children?: ReactNode;
    onZoomIn: () => void;
    onZoomOut: () => void;
    onChange: (scale: number) => void;
    onFit: () => void;
}

export const ZoomControl: FC<ZoomControlProps> = ({
    label,
    scale,
    min,
    max,
    presets = DEFAULT_PRESETS,
    fitDisabled = false,
    style,
    children,
    onZoomIn,
    onZoomOut,
    onChange,
    onFit
}) => {
    const id = useId();
    const popup = useRef<HTMLDivElement>(null);
    const percent = Math.round(scale * 100);
    const closePopup = () => popup.current?.hidePopover?.();

    // Presets and Fit can land between the keyboard's ten-percentage-point steps.
    const stepZoom = (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
            event.preventDefault();
            onZoomIn();

            return;
        }

        if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
            event.preventDefault();
            onZoomOut();
        }
    };

    const handleFit = () => {
        closePopup();
        onFit();
    };

    return (
        <div
            className={styles.pill}
            style={style}
            role="group"
            aria-label={label}
            data-flow-stop=""
        >
            <button
                type="button"
                className={styles.zoom}
                aria-label="Zoom out"
                title="Zoom out"
                disabled={scale <= min}
                onClick={onZoomOut}
            >
                <Minus size={16} aria-hidden="true" />
            </button>
            <button
                type="button"
                className={styles.zoom}
                popoverTarget={id}
                aria-label={`Zoom ${percent}%`}
            >
                {percent}% <ChevronDown size={14} aria-hidden="true" />
            </button>
            <button
                type="button"
                className={styles.zoom}
                aria-label="Zoom in"
                title="Zoom in"
                disabled={scale >= max}
                onClick={onZoomIn}
            >
                <Plus size={16} aria-hidden="true" />
            </button>
            <div ref={popup} className={styles.presets} id={id} popover="auto">
                {children}
                <Slider
                    label="Zoom level"
                    min={min}
                    max={max}
                    step="any"
                    valueText={`${percent}%`}
                    onKeyDown={stepZoom}
                    value={scale}
                    onChange={onChange}
                />
                <div className={styles.presetActions}>
                    <button type="button" disabled={fitDisabled} onClick={handleFit}>
                        Fit
                    </button>
                    {presets.map((value) => (
                        <button
                            type="button"
                            key={value}
                            onClick={() => {
                                onChange(value);
                                closePopup();
                            }}
                        >
                            {value * 100}%
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};
