import React, { FC, SubmitEvent, useState } from 'react';
import { sharingRequest } from 'src/app/services/invitations';
import type { Workspace } from 'src/app/services/api';
import { Button, Field, Problem } from 'src/ui/components/Controls';
import styles from '../Sharing.css';

/** The name an invitation shows; an admin can change it. */
export const WorkspaceName: FC<{ workspace: Workspace; onChanged: (name: string) => void }> = ({
    workspace,
    onChanged
}) => {
    const [draft, setDraft] = useState(workspace.name);
    const [busy, setBusy] = useState(false);
    const [problem, setProblem] = useState<string>();
    const name = draft.trim();

    const rename = async (event: SubmitEvent) => {
        event.preventDefault();
        setBusy(true);
        setProblem(undefined);
        try {
            await sharingRequest<void>(
                'PUT',
                `/workspaces/${encodeURIComponent(workspace.id)}/name`,
                { name }
            );
            setDraft(name);
            onChanged(name);
        } catch (error) {
            setProblem(error instanceof Error ? error.message : 'The name could not be changed.');
        } finally {
            setBusy(false);
        }
    };

    return (
        <section className={styles.card} aria-labelledby="name-heading">
            <h2 id="name-heading">Name</h2>
            <form onSubmit={rename}>
                <Field
                    label="Workspace name"
                    type="text"
                    required
                    maxLength={200}
                    value={draft}
                    disabled={busy}
                    onChange={(event) => setDraft(event.target.value)}
                />
                <Button type="submit" disabled={busy || !name || name === workspace.name}>
                    Rename
                </Button>
            </form>
            {problem && <Problem>{problem}</Problem>}
        </section>
    );
};
