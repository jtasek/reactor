import type { ProposedOperation } from './operations';

/** The keys and variable names a change adds, which other changes of its proposal may use. */
function added(operation: ProposedOperation): string[] {
    switch (operation.op) {
        case 'addEntity':
            return [
                operation.key,
                ...operation.fields.map(({ key }) => key),
                ...(operation.records ?? []).flatMap(({ key }) => key ?? [])
            ];
        case 'addRecords':
            return operation.records.flatMap(({ key }) => key ?? []);
        case 'addVariable':
            // Text can name a variable: ${name}.
            return [operation.key, `\${${operation.name}`];
        case 'addFrame':
        case 'addShape':
            return [operation.key];
        default:
            return [];
    }
}

function mentions(value: unknown, keys: readonly string[]): boolean {
    if (typeof value === 'string') {
        return keys.some((key) => value === key || (key.startsWith('${') && value.includes(key)));
    }
    if (!value || typeof value !== 'object') {
        return false;
    }

    return Array.isArray(value)
        ? value.some((item) => mentions(item, keys))
        : Object.entries(value).some(([key, item]) => keys.includes(key) || mentions(item, keys));
}

/** For each change of a proposal, the other changes it can't do without, by index. */
export function neededChanges(operations: readonly ProposedOperation[]): Set<number>[] {
    const keys = operations.map(added);
    const direct = operations.map((operation, index) =>
        keys.flatMap((names, other) =>
            other !== index && names.length > 0 && mentions(operation, names) ? [other] : []
        )
    );

    return operations.map((_, index) => {
        const needed = new Set<number>();
        const visit = (from: number) =>
            direct[from].forEach((other) => {
                if (other !== index && !needed.has(other)) {
                    needed.add(other);
                    visit(other);
                }
            });
        visit(index);

        return needed;
    });
}

/**
 * Leaves the change at `index` out of the chosen ones or takes it back in, together with the
 * changes that need it or that it needs. `left` holds the changes left out.
 */
export function toggleChange(
    left: ReadonlySet<number>,
    needed: readonly ReadonlySet<number>[],
    index: number
): Set<number> {
    const next = new Set(left);
    if (left.has(index)) {
        [index, ...needed[index]].forEach((item) => next.delete(item));
    } else {
        next.add(index);
        needed.forEach((others, item) => others.has(index) && next.add(item));
    }

    return next;
}
