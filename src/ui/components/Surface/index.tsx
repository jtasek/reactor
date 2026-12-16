import { useSelectionOverlay } from 'src/app/selectionHooks';
import React, { FC, useMemo } from 'react';
import { FrameGrips, Frames } from '../Frames/Frames';
import { ScreenViews } from '../Frames/ScreenViews';
import { Camera } from './Camera';
import { ErrorBoundary } from '../ErrorBoundary';
import { GridContainer as Grid } from '../Grid';
import { GuideGrips, Guides } from './Guides';
import { Rulers } from '../Rulers';
import { SelectionMenu } from '../SelectionMenu';
import { SelectionBadge } from '../SelectionMenu/SelectionBadge';
import { AiSelectionButton } from '../SelectionMenu/AiSelectionButton';
import { AiCanvasBar } from '../EditWithWords';
import { Shapes } from './Shapes';
import { SnapLines } from '../SnapLines';
import { Measures } from '../SnapLines/Measures';
import { Presence } from '../Presence';
import { Stack } from 'src/tools/components/Stack';
import { LargeSelectionBox, LargeSelectionProvider } from '../Selectable/LargeSelection';
import { Surface } from './Surface';
import { CanvasLayer } from 'src/canvas/CanvasLayer';

function isCanvasRendererEnabled(): boolean {
    if (typeof window === 'undefined') {
        return false;
    }

    return new URLSearchParams(window.location.search).get('renderer') === 'canvas';
}

export const Canvas: FC = () => {
    const overlay = useSelectionOverlay();
    const canvasBacked = useMemo(isCanvasRendererEnabled, []);

    return (
        <>
            <Surface canvasBacked={canvasBacked}>
                <Grid />
                <GuideGrips />
                <Camera>
                    <LargeSelectionProvider>
                        <ErrorBoundary
                            fallback={<h1>Something went wrong while rendering shapes</h1>}
                        >
                            <FrameGrips />
                            {canvasBacked && <CanvasLayer />}
                            <Shapes canvasBacked={canvasBacked} />
                            <ScreenViews />
                            <Frames />
                            <SnapLines />
                            <Measures overlay={overlay} />
                            <LargeSelectionBox overlay={overlay} />
                            <Stack />
                            <Presence />
                        </ErrorBoundary>
                    </LargeSelectionProvider>
                </Camera>
                <Guides />
                <Rulers />
            </Surface>
            <SelectionMenu overlay={overlay} />
            <SelectionBadge overlay={overlay} />
            <AiSelectionButton overlay={overlay} />
            <AiCanvasBar />
        </>
    );
};
