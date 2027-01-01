import type { Operation, Reading } from './interpret';

export interface DataFieldContext {
    name: string;
    type: 'text' | 'number' | 'boolean' | 'date' | 'choice' | 'reference';
    required: boolean;
    options?: string[];
    targetEntityId?: string;
}

export interface DataEntityContext {
    name: string;
    labelFieldId?: string;
    fields: Record<string, DataFieldContext>;
    recordCount: number;
    records: Record<string, string>;
}

export type DataContext = Record<string, DataEntityContext>;

type FieldType = DataFieldContext['type'];

const MAX_SAMPLE_RECORDS = 10;
const DEFAULT_SAMPLE_RECORDS = 3;

const NUMBER_HINTS =
    /\b(age|amount|balance|count|cost|discount|height|index|limit|order|percent|points|price|qty|quantity|rank|rate|rating|score|size|stock|total|weight|width|year)\b/i;
const BOOLEAN_HINTS =
    /^(is|has|can|should|active|enabled|featured|paid|published|verified|in stock)\b/i;
const DATE_HINTS = /\b(date|birthday|born|created|due|ends|expires|joined|starts|updated)\b/i;

function slugKey(prefix: string, name: string, index: number): string {
    const clean = name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');

    return `${prefix}-${clean || index + 1}-${index + 1}`;
}

function inferFieldType(name: string, explicit?: string): FieldType {
    const normalized = explicit?.trim().toLowerCase();

    if (
        normalized === 'text' ||
        normalized === 'number' ||
        normalized === 'boolean' ||
        normalized === 'date'
    ) {
        return normalized;
    }
    if (normalized === 'bool' || normalized === 'checkbox') {
        return 'boolean';
    }
    if (normalized === 'num' || normalized === 'int' || normalized === 'float') {
        return 'number';
    }
    if (BOOLEAN_HINTS.test(name)) {
        return 'boolean';
    }
    if (DATE_HINTS.test(name)) {
        return 'date';
    }
    if (NUMBER_HINTS.test(name)) {
        return 'number';
    }

    return 'text';
}

function sampleValue(
    field: { name: string; type: FieldType; options?: string[]; targetEntityId?: string },
    index: number,
    data?: DataContext
) {
    const n = index + 1;

    switch (field.type) {
        case 'number':
            return n * 10;
        case 'boolean':
            return n % 2 === 1;
        case 'date':
            return `2026-01-${String(Math.min(28, n)).padStart(2, '0')}`;
        case 'choice':
            return field.options?.[index % Math.max(1, field.options.length)] ?? null;
        case 'reference': {
            const targetRecords = field.targetEntityId
                ? Object.keys(data?.[field.targetEntityId]?.records ?? {})
                : [];

            return targetRecords[index % Math.max(1, targetRecords.length)] ?? null;
        }
        case 'text': {
            if (/email/i.test(field.name)) {
                return `person${n}@example.com`;
            }
            if (/phone|tel/i.test(field.name)) {
                return `+1 555-010${n}`;
            }

            return `${field.name} ${n}`;
        }
    }
}

function parseFieldSpecs(raw: string) {
    return (
        raw
            // Not inside parentheses, so "Price (number, required)" stays one field.
            .split(/(?:\s*,\s*(?:and\s+)?|\s+and\s+)(?![^(]*\))/i)
            .map((part) => part.trim())
            .filter(Boolean)
            .map((part, index) => {
                const match = part.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
                const rawName = (match ? match[1] : part).replace(/^["“]|["”]$/g, '').trim();
                const required = /\brequired\b/i.test(match?.[2] ?? '');
                const typeWord = match?.[2]?.replace(/,?\s*\brequired\b\s*,?/gi, '').trim();
                const name = rawName || `Field ${index + 1}`;
                const type = inferFieldType(name, typeWord);

                return {
                    key: slugKey('field', name, index),
                    name,
                    type,
                    required
                };
            })
    );
}

function findEntity(data: DataContext | undefined, query: string) {
    const needle = query
        .trim()
        .replace(/^["“]|["”]$/g, '')
        .toLowerCase();

    if (!data || !needle) {
        return undefined;
    }

    return Object.entries(data).find(([, entity]) => entity.name.toLowerCase() === needle);
}

function listEntities(data: DataContext | undefined, fieldName?: string): Reading {
    const entries = Object.values(data ?? {});

    if (entries.length === 0) {
        return {
            operations: [],
            text: 'There are no entities yet. Try `add entity "Customers" with Name, Email, Active`.'
        };
    }

    const lines = entries.map((entity) => {
        const fields = Object.values(entity.fields)
            .map((field) => `${field.name} (${field.type})`)
            .join(', ');
        const rows = `${entity.recordCount} ${entity.recordCount === 1 ? 'record' : 'records'}`;

        return `- **${entity.name}** (${rows})${fields ? `: ${fields}` : ''}`;
    });

    return {
        operations: [],
        text: [
            fieldName ? `# Entities shared with ${fieldName}` : '# Entities in this document',
            ...lines
        ].join('\n')
    };
}

function addSampleRecords(
    entityId: string,
    entity: DataEntityContext,
    count: number,
    data?: DataContext
): Reading {
    const fields = Object.entries(entity.fields);

    if (fields.length === 0) {
        return {
            operations: [],
            text: `${entity.name} has no fields yet. Add fields first before adding sample records.`
        };
    }

    const clamped = Math.max(1, Math.min(MAX_SAMPLE_RECORDS, count));
    const records = Array.from({ length: clamped }, (_, index) => ({
        values: Object.fromEntries(
            fields
                .map(
                    ([fieldId, field]) =>
                        [fieldId, sampleValue(field, entity.recordCount + index, data)] as const
                )
                .filter(([, value]) => value !== null)
        )
    }));

    return {
        operations: [{ op: 'addRecords', entity: entityId, records }],
        text: ''
    };
}

/**
 * Interprets Data-page requests for the offline local assistant. `fieldName` is the selected
 * field, when `data` holds only what it needs.
 */
export function readData(
    prompt: string,
    data?: DataContext,
    fieldName?: string
): Reading | undefined {
    const trimmed = prompt.trim().replace(/[.!?]+$/, '');

    if (/^(list|show|describe)\s+(entities|tables|data|schema)\b/i.test(trimmed)) {
        return listEntities(data, fieldName);
    }

    const addRecordsMatch = trimmed.match(
        /^(?:add|create|generate)\s+(?:(\d+|a|an|one|two|three|four|five)\s+)?(?:sample\s+)?(?:records?|rows?)\s+(?:to|for|in)\s+(.+)$/i
    );
    if (addRecordsMatch) {
        const countWord = addRecordsMatch[1]?.toLowerCase();
        const words: Record<string, number> = {
            a: 1,
            an: 1,
            one: 1,
            two: 2,
            three: 3,
            four: 4,
            five: 5
        };
        const count = countWord
            ? (words[countWord] ?? Number(countWord)) || 1
            : DEFAULT_SAMPLE_RECORDS;
        const found = findEntity(data, addRecordsMatch[2]);

        if (!found) {
            return {
                operations: [],
                text: fieldName
                    ? `I only see the entities shared with the field ${fieldName}. Choose **All fields** to work with “${addRecordsMatch[2].trim()}”.`
                    : `I could not find an entity named “${addRecordsMatch[2].trim()}”. Try \`list entities\`.`
            };
        }

        return addSampleRecords(found[0], found[1], count, data);
    }

    const addEntityMatch = trimmed.match(
        /^(?:add|create|new)\s+(?:an?\s+)?(?:entity|table)\s+(?:"([^"]+)"|“([^”]+)”|([^\s,]+))(?:\s+with\s+(.+))?$/i
    );
    if (addEntityMatch) {
        const name = (addEntityMatch[1] ?? addEntityMatch[2] ?? addEntityMatch[3] ?? '').trim();

        if (findEntity(data, name)) {
            return {
                operations: [],
                text: `An entity named “${name}” already exists. Try \`add 3 sample records to ${name}\`.`
            };
        }

        let rest = addEntityMatch[4]?.trim() ?? '';
        let sampleCount = 0;

        const recordsTail = rest.match(
            /(?:^|,\s*(?:and\s+)?|\s+(?:and|with)\s+)(?:(\d+)\s+(?:sample\s+)?|(?:some\s+)?sample\s+)(?:records?|rows?)$/i
        );
        if (recordsTail) {
            sampleCount = Math.min(
                MAX_SAMPLE_RECORDS,
                Math.max(1, Number(recordsTail[1] ?? DEFAULT_SAMPLE_RECORDS))
            );
            rest = rest.slice(0, recordsTail.index).trim();
        }

        const fields = rest
            ? parseFieldSpecs(rest)
            : [
                  {
                      key: slugKey('field', 'Name', 0),
                      name: 'Name',
                      type: 'text' as const,
                      required: true
                  }
              ];
        const unsupported = rest.match(/\((choice|reference)\b[^)]*\)/i);
        if (unsupported) {
            return {
                operations: [],
                text: `I can’t make ${unsupported[1].toLowerCase()} fields offline. Use text, number, boolean or date, then change the field’s type on Data.`
            };
        }
        const existingKeys = new Set(Object.keys(data ?? {}));
        let suffix = existingKeys.size;
        let entityKey = slugKey('entity', name, suffix);
        while (existingKeys.has(entityKey)) {
            suffix += 1;
            entityKey = slugKey('entity', name, suffix);
        }
        const operations: Operation[] = [
            {
                op: 'addEntity',
                key: entityKey,
                name,
                fields
            }
        ];

        if (sampleCount > 0) {
            operations.push({
                op: 'addRecords',
                entity: entityKey,
                records: Array.from({ length: sampleCount }, (_, index) => ({
                    values: Object.fromEntries(
                        fields.map((field) => [field.key, sampleValue(field, index)])
                    )
                }))
            });
        }

        return { operations, text: '' };
    }

    return undefined;
}

/** Concise help tailored to the Data page. */
export function dataHelp(data?: DataContext): string {
    const first = Object.values(data ?? {})[0]?.name ?? 'Customers';

    return [
        'I work offline on this document’s data model.',
        '**Create an entity**',
        '- `add entity "Customers" with Name, Email, Active`',
        '- `add entity "Products" with Title, Price (number), In stock (boolean) and 3 sample records`',
        '**Add records or inspect**',
        `- \`add 3 sample records to ${first}\``,
        '- `list entities`'
    ].join('\n');
}

/** Tab-completion sentences tailored to the Data page. */
export function dataCompletions(data?: DataContext): string[] {
    const first = Object.values(data ?? {})[0]?.name;

    return [
        ...(first ? [`add 3 sample records to ${first}`] : []),
        'add entity "Customers" with Name, Email, Active',
        'add entity "Products" with Title, Price (number), In stock (boolean) and 3 sample records',
        'list entities',
        'help'
    ];
}
