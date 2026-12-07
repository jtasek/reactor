import { FC, useLayoutEffect } from 'react';
import { getCommands } from 'src/app/actions/startup';
import { publishCommandAvailability } from 'src/app/commandAvailability';
import { useReaction } from 'src/app/hooks';
import type { Context } from 'src/app';
import type { Command } from 'src/app/types';
import { storeOf } from 'src/app/storeOf';
import { readingDerivedOnce } from 'src/app/derivedMemo';

type State = Context['state'];

const guarded = (guard: Command['canExecute'], state: State) => {
    try {
        return guard({ state });
    } catch (error) {
        // A guard that cannot read a document mid-switch offers nothing.
        console.error(error);

        return false;
    }
};

/** Whether each command can run and which are on, or null while a gesture is changing shapes or is a press. */
function readAvailability(state: State) {
    const { gesture } = state.events.pointer;
    const { kind } = gesture;

    if (
        (kind !== 'idle' && kind !== 'marquee' && kind !== 'drawing' && kind !== 'pinching') ||
        (kind === 'marquee' && !gesture.dragged)
    ) {
        return null;
    }

    const commands = getCommands();

    return {
        available: Object.fromEntries(
            commands.map((command) => [command.id, guarded(command.canExecute, state)])
        ),
        on: Object.fromEntries(
            commands.flatMap((command) =>
                command.isOn ? [[command.id, guarded(command.isOn, state)]] : []
            )
        )
    };
}

/**
 * Works out whether each command can run, for every button and menu at once,
 * from the store behind `reaction`. It is the one subscriber to what the guards read, and answers
 * as the store changes, so buttons render with the change that enabled them: a
 * dialog closing hands the focus back to a button that is already enabled.
 * While a gesture is changing shapes it waits, as no command is taken
 * mid-gesture and guards that read geometry would run on every pointer move.
 * A press on empty canvas waits too until it drags: as a click it changes
 * nothing until release, and guards that read a large selection would run
 * at every press.
 * Returns how to stop.
 *
 * Each answer is tracked afresh. An Overmind reaction keeps every path it has
 * ever read, so once each shape had been selected (after a paste, say) it stayed
 * subscribed to all of them and every click re-subscribed thousands of paths.
 */
export function watchCommandAvailability(reaction: Context['reaction']) {
    const store = storeOf(reaction);
    let stopListening: (() => void) | undefined;
    let stopped = false;

    const answer = () => {
        stopListening?.();

        const tree = store.getTrackStateTree();
        let answers = null as ReturnType<typeof readAvailability>;

        // A throw here would leave the tree tracking every later read and end
        // the watching, so a failed answer offers nothing and waits for a change.
        tree.trackScope(() => {
            try {
                answers = readingDerivedOnce(store, tree, () =>
                    readAvailability(tree.state as State)
                );
            } catch (error) {
                console.error(error);
                answers = { available: {}, on: {} };
            }
        });
        stopListening = tree.subscribe(() => {
            if (!stopped) {
                answer();
            }
        });

        if (answers) {
            publishCommandAvailability(answers.available, answers.on);
        }
    };

    answer();

    return () => {
        stopped = true;
        stopListening?.();
    };
}

/** Answers for the app's store while mounted. Draws nothing. */
export const CommandAvailability: FC = () => {
    const reaction = useReaction();

    useLayoutEffect(() => watchCommandAvailability(reaction), [reaction]);

    return null;
};
