import { useAppState, useCommandEnabled, usePlacedCommands } from 'src/app/hooks';
import { selectionContainer, selectedItems } from 'src/app/membership';
import {
    AlignCenterCommand,
    BringToFrontCommand,
    CloneCommand,
    CreateComponentCommand,
    DeleteCommand,
    DetachInstanceCommand,
    GroupCommand,
    HighlightLayerCommand,
    PasteCommand,
    RedoCommand,
    SelectComponentSourceCommand,
    ShowAllCommand,
    SpaceBetweenHorizontallyCommand,
    UndoCommand,
    UngroupCommand,
    UnlockCommand
} from 'src/commands';

export const historyCommands = [UndoCommand, RedoCommand];

function useSelectionLabel() {
    return useAppState((state) => {
        const document = state.currentDocument;
        const frame = document.selectedFrameId && document.frames[document.selectedFrameId];

        if (frame) {
            return { name: frame.name, type: 'frame' as const };
        }

        const container = selectionContainer(document);

        if (container) {
            return container;
        }

        const { shapes, groups } = selectedItems(document);
        const count = shapes.length + groups.length;

        if (count > 1) {
            return { name: `${count} selected`, type: 'selection' as const };
        }

        if (shapes.length > 0) {
            return { name: shapes[0].name, type: shapes[0].type };
        }

        const guides = Object.keys(state.session.selectedGuideIds);

        if (state.ui.guides.visible && guides.length > 0) {
            return {
                name: guides.length === 1 ? 'Guide' : `${guides.length} guides`,
                type: 'guide' as const
            };
        }

        return { name: 'Canvas', type: 'surface' as const };
    });
}

export type SelectionType = ReturnType<typeof useSelectionLabel>['type'];

interface PrimaryCapabilities {
    canUnlock: boolean;
    canSpace: boolean;
    canHighlight: boolean;
}

function primaryCommands(
    type: SelectionType,
    { canUnlock, canSpace, canHighlight }: PrimaryCapabilities
) {
    if (canUnlock) {
        return [UnlockCommand];
    }

    switch (type) {
        case 'surface':
            return [PasteCommand, ShowAllCommand, ...(canHighlight ? [HighlightLayerCommand] : [])];
        case 'guide':
        case 'frame':
            return [DeleteCommand];
        case 'instance':
            return [
                SelectComponentSourceCommand,
                DetachInstanceCommand,
                CloneCommand,
                DeleteCommand
            ];
        case 'component':
            return [CloneCommand, BringToFrontCommand, DeleteCommand];
        case 'group':
            return [UngroupCommand, CloneCommand, CreateComponentCommand, DeleteCommand];
        case 'selection':
            return [
                GroupCommand,
                AlignCenterCommand,
                ...(canSpace ? [SpaceBetweenHorizontallyCommand] : []),
                CloneCommand,
                DeleteCommand
            ];
        default:
            return [
                CloneCommand,
                canHighlight ? HighlightLayerCommand : BringToFrontCommand,
                CreateComponentCommand,
                DeleteCommand
            ];
    }
}

export function useSelectionBar() {
    const selection = useSelectionLabel();
    const commands = usePlacedCommands('commandBar');
    const canUnlock = useCommandEnabled(UnlockCommand);
    const canSpace = useCommandEnabled(SpaceBetweenHorizontallyCommand);
    const canHighlight = useCommandEnabled(HighlightLayerCommand);
    const primary = primaryCommands(selection.type, { canUnlock, canSpace, canHighlight });
    const visible = [...historyCommands, ...primary];
    const other = commands.filter((command) => !visible.includes(command));

    return { selection, primary, visible, other };
}
