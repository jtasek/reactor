import * as screenViews from 'src/app/screenViewGeometry';
import * as data from 'src/app/dataEdits';
import { ExportSvgCommand } from 'src/commands/export';
import { OpenPrototypeCommand } from 'src/commands/prototype';
import { OpenFlowCommand } from 'src/commands/flow';
import { OpenCommandLineCommand } from 'src/commands/commandLine';
import * as componentProperties from 'src/app/componentPropertyEdits';
import * as layout from 'src/app/contextualLayout';
import * as roles from 'src/app/roleEdits';
import * as pointer from 'src/events/pointerEdits';
import * as shapes from 'src/app/shapeEdits';
import * as visibility from 'src/app/visibilityEdits';
import * as groups from 'src/app/groupEdits';
import * as clipboardEdits from 'src/app/clipboardEdits';
import * as frames from 'src/app/frameEdits';
import * as dimensions from 'src/app/variableDimensionEdits';
import * as aliases from 'src/app/variableAliases';
import * as alignment from 'src/app/alignment';
import * as clipboard from 'src/app/clipboard';
import * as operations from 'src/app/operationBatches';
import { provideEditorHelpers } from 'src/app/editorHelpers';
import * as library from 'src/app/componentLibrary';
import * as notices from 'src/app/notices';
import * as showing from 'src/app/showFrame';
import * as snapping from 'src/app/snapping';
import {
    AlignBottomCommand,
    AlignCenterCommand,
    AlignLeftCommand,
    AlignMiddleCommand,
    AlignRightCommand,
    AlignTopCommand,
    SpaceBetweenHorizontallyCommand,
    SpaceBetweenVerticallyCommand,
    SpaceEquallyHorizontallyCommand,
    SpaceEquallyVerticallyCommand,
    BringToFrontCommand,
    CloneCommand,
    CopyCommand,
    CreateComponentCommand,
    LeaveComponentSourceCommand,
    DetachInstanceCommand,
    CutCommand,
    DeleteCommand,
    EditWithWordsCommand,
    GroupCommand,
    HideCommand,
    HighlightLayerCommand,
    LayerCommand,
    LockCommand,
    MoveDownCommand,
    MoveLeftCommand,
    MoveRightCommand,
    MoveUpCommand,
    NewLayerCommand,
    PasteCommand,
    RedoCommand,
    RemoveFromGroupCommand,
    ResetDocumentCommand,
    DocumentHistoryCommand,
    SelectAllCommand,
    SendToBackCommand,
    SelectComponentSourceCommand,
    ResetComponentOverridesCommand,
    ShowAllCommand,
    ShowShortcutsCommand,
    UndoCommand,
    UngroupCommand,
    UnlayerCommand,
    UnlockCommand,
    ZoomFitCommand,
    ZoomInCommand,
    ZoomOutCommand,
    ZoomResetCommand
} from 'src/commands';

import {
    FrameTool,
    HandTool,
    EllipseTool,
    ImageTool,
    InstanceTool,
    LineTool,
    ArrowTool,
    MoveTool,
    PencilTool,
    PenTool,
    FinishPathCommand,
    RemovePathPointCommand,
    RectTool,
    SelectTool,
    TextTool
} from 'src/tools';
import { registerCommand, registerTool } from 'src/app/actions/startup';

function registerCommands() {
    // Ahead of Delete and Back to canvas, which share their keys while a path is drawn.
    registerCommand(RemovePathPointCommand);
    registerCommand(FinishPathCommand);
    registerCommand(OpenFlowCommand);
    registerCommand(OpenCommandLineCommand);
    registerCommand(OpenPrototypeCommand);
    registerCommand(UndoCommand);
    registerCommand(RedoCommand);
    registerCommand(DeleteCommand);
    registerCommand(MoveLeftCommand);
    registerCommand(MoveRightCommand);
    registerCommand(MoveUpCommand);
    registerCommand(MoveDownCommand);
    registerCommand(CloneCommand);
    registerCommand(CreateComponentCommand);
    registerCommand(LeaveComponentSourceCommand);
    registerCommand(SelectComponentSourceCommand);
    registerCommand(ResetComponentOverridesCommand);
    registerCommand(DetachInstanceCommand);
    registerCommand(CopyCommand);
    registerCommand(CutCommand);
    registerCommand(PasteCommand);
    registerCommand(GroupCommand);
    registerCommand(UngroupCommand);
    registerCommand(RemoveFromGroupCommand);
    registerCommand(LayerCommand);
    registerCommand(NewLayerCommand);
    registerCommand(UnlayerCommand);
    registerCommand(HighlightLayerCommand);
    registerCommand(AlignLeftCommand);
    registerCommand(AlignCenterCommand);
    registerCommand(AlignRightCommand);
    registerCommand(AlignTopCommand);
    registerCommand(AlignMiddleCommand);
    registerCommand(AlignBottomCommand);
    registerCommand(SpaceBetweenHorizontallyCommand);
    registerCommand(SpaceBetweenVerticallyCommand);
    registerCommand(SpaceEquallyHorizontallyCommand);
    registerCommand(SpaceEquallyVerticallyCommand);
    registerCommand(BringToFrontCommand);
    registerCommand(SendToBackCommand);
    registerCommand(HideCommand);
    registerCommand(ShowAllCommand);
    registerCommand(LockCommand);
    registerCommand(UnlockCommand);
    registerCommand(ZoomInCommand);
    registerCommand(ZoomOutCommand);
    registerCommand(ZoomResetCommand);
    registerCommand(ZoomFitCommand);
    registerCommand(SelectAllCommand);
    registerCommand(ShowShortcutsCommand);
    registerCommand(ResetDocumentCommand);
    // Registered after Reset document, so the document group keeps its place in the bar.
    registerCommand(ExportSvgCommand);
    registerCommand(DocumentHistoryCommand);
    registerCommand(EditWithWordsCommand);
}

function registerTools() {
    registerTool(SelectTool);
    registerTool(MoveTool);
    registerTool(HandTool);
    registerTool(FrameTool);
    registerTool(RectTool);
    registerTool(EllipseTool);
    registerTool(TextTool);
    registerTool(ImageTool);
    registerTool(InstanceTool);
    registerTool(LineTool);
    registerTool(ArrowTool);
    registerTool(PencilTool);
    registerTool(PenTool);
}

/**
 * Registers the editor's commands and tools, in the order the command bar and the
 * tool bar list them, and provides the helpers its actions run. They load with the
 * editor page, not at startup, so the other pages open without them; registering
 * again changes nothing.
 */
export function registerEditor() {
    registerCommands();
    registerTools();
    provideEditorHelpers({
        data,
        componentProperties,
        layout,
        screenViews,
        roles,
        pointer,
        clipboardEdits,
        frames,
        groups,
        shapes,
        visibility,
        dimensions,
        aliases,
        alignment,
        clipboard,
        operations,
        snapping,
        library,
        notices,
        showing
    });
}
