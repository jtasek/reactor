import { FC, useLayoutEffect } from 'react';
import { effect } from 'alien-signals';
import { getCommands } from 'src/app/actions/startup';
import { publishCommandAvailability } from 'src/app/commandAvailability';
import { untrackedRead, useStore } from 'src/store';
import type { AppState, Context } from 'src/app';
import type { Command } from 'src/app/types';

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
 * reacting automatically to whatever guards read on the latest pass.
 * While a gesture is changing shapes (or a press on empty canvas has not dragged)
 * it returns early so guards are neither evaluated nor subscribed mid-gesture.
 * Returns how to stop.
 */
export function watchCommandAvailability(state: State) {
    return effect(() => {
        let answers: ReturnType<typeof readAvailability>;

        try {
            answers = readAvailability(state);
        } catch (error) {
            console.error(error);
            answers = { available: {}, on: {} };
        }

        if (answers) {
            untrackedRead(() => publishCommandAvailability(answers.available, answers.on));
        }
    });
}

/** Answers for the app's store while mounted. Draws nothing. */
export const CommandAvailability: FC = () => {
    const store = useStore<AppState>();

    useLayoutEffect(() => watchCommandAvailability(store.state), [store]);

    return null;
};
