import { Context } from 'src/app';
import { canvasExtent } from 'src/app/canvasExtent';
import { fitCanvas } from 'src/ui/components/PanelLayout/fitCanvas';

export const zoomIn = ({ actions }: Context) => {
    actions.tools.zoomIn();
};

export const zoomOut = ({ actions }: Context) => {
    actions.tools.zoomOut();
};

export const zoomReset = ({ actions }: Context) => {
    actions.tools.zoomReset();
};

/** Shows everything on the canvas in the space the panels leave. */
export const zoomToFit = ({ state, actions, effects }: Context) => {
    const bounds = canvasExtent(state.currentDocument);

    if (!bounds) {
        actions.tools.zoomReset();

        return;
    }

    const space = fitCanvas(effects.viewSize(), bounds);

    if (space) {
        actions.tools.zoomToAnchor({
            ...space,
            anchor: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
        });
    }
};
