import { createComponent, createShape } from 'src/app/factories';
import { orderAbove } from 'src/app/drawOrder';
import { DEFAULT_LIST_GAP } from 'src/app/dataLists';
import type { Document, Shape, ShapeInput, Component, Frame, Variable } from 'src/app/types';
import type { DataEntity, DataField, DataRecord, DataRule, DataValue } from 'src/app/dataTypes';
import { buildCheckout, CHECKOUT_LOOK } from './checkout';
import { STARTER_TEMPLATES, type StarterTemplateId } from './catalog';

export interface StarterPage {
    id: string;
    name: string;
    index: number;
    viewName: string;
    width: number;
    height: number;
    gap: number;
}

export type StarterDocument = Pick<
    Document,
    | 'name'
    | 'frames'
    | 'shapes'
    | 'shapesIds'
    | 'components'
    | 'camera'
    | 'dataEntities'
    | 'dataFields'
    | 'dataRecords'
    | 'dataRules'
    | 'variables'
>;
const WIDTH = 480;
const HEIGHT = 640;
const INSET = 32;
const CONTENT_WIDTH = WIDTH - INSET * 2;
const VIEW_GAP = 80;
const INK = '#20242c';
const MUTED = '#626b78';
const ACCENT = '#275de5';
const WHITE = '#ffffff';
const LINE = '#dce1e9';
const LOOK = { brand: ACCENT, text: INK, radius: 8 };
const CARD_HEIGHT = 72;
/** Opens the three views to the right of the Explorer, with all three in a laptop-wide window. */
const CAMERA = { position: { x: 360, y: 80 }, scale: 0.75 };

/** Ordinary editable graph records. No template runtime or account integration is required. */
export function buildStarterTemplate(
    templateId: StarterTemplateId,
    newId: () => string
): StarterDocument {
    const template = STARTER_TEMPLATES.find(({ id }) => id === templateId);

    if (!template) {
        throw new Error('Unknown starter template');
    }

    const shapes: Record<string, Shape> = {};
    const shapesIds: string[] = [];
    const components: Record<string, Component> = {};
    const frames: Record<string, Frame> = {};
    const dataEntities: Record<string, DataEntity> = {};
    const dataFields: Record<string, DataField> = {};
    const dataRecords: Record<string, DataRecord> = {};
    const dataRules: Record<string, DataRule> = {};
    // The look a starter is changed by: its shapes follow these rather than repeat the values.
    const look = templateId === 'checkout' ? CHECKOUT_LOOK : LOOK;
    const [brand, ink, radius] = [newId(), newId(), newId()];
    const variables: Record<string, Variable> = {
        [brand]: { id: brand, name: 'color/brand', type: 'color', values: { default: look.brand } },
        [ink]: { id: ink, name: 'color/text', type: 'color', values: { default: look.text } },
        [radius]: {
            id: radius,
            name: 'radius/control',
            type: 'number',
            values: { default: look.radius }
        }
    };
    /** The variables whose values the shape was drawn with. */
    const bindingsOf = (shape: Shape): Record<string, string> => {
        const color = (value: string | undefined) =>
            value === look.brand ? brand : value === look.text ? ink : undefined;
        const found = {
            fill: 'fill' in shape ? color(shape.fill) : undefined,
            stroke: 'stroke' in shape ? color(shape.stroke) : undefined,
            cornerRadius:
                shape.type === 'rectangle' && shape.cornerRadius === look.radius
                    ? radius
                    : undefined
        };

        return Object.fromEntries(
            Object.entries(found).filter((entry): entry is [string, string] => Boolean(entry[1]))
        );
    };
    const add = (input: ShapeInput & Pick<Shape, 'name'> & Partial<Pick<Shape, 'visible'>>) => {
        const previous = shapesIds.at(-1);
        const id = newId();
        const shape = {
            ...createShape({
                ...input,
                order: orderAbove(previous ? shapes[previous].order : null)
            }),
            id,
            key: id,
            selected: false
        };
        shapes[id] = shape;
        const bindings = bindingsOf(shapes[id]);

        if (Object.keys(bindings).length > 0) {
            shapes[id].bindings = bindings;
        }
        shapesIds.push(id);

        return id;
    };
    const text = (value: string, y: number, parentFrameId?: string, fontSize = 16, color = INK) =>
        add({
            type: 'text',
            name: value,
            value,
            position: { x: INSET, y },
            fontSize,
            fill: color,
            wrapWidth: CONTENT_WIDTH,
            parentFrameId
        });
    const control = (name: string, role: 'button' | 'input') => {
        const background = add({
            type: 'rectangle',
            name: `${name} background`,
            position: { x: 0, y: 0 },
            size: { width: CONTENT_WIDTH, height: 48 },
            cornerRadius: 8,
            fill: role === 'button' ? ACCENT : WHITE,
            stroke: role === 'button' ? ACCENT : LINE
        });
        const label = add({
            type: 'text',
            name: `${name} label`,
            value: name,
            position: { x: 16, y: 30 },
            fontSize: 16,
            fill: role === 'button' ? WHITE : MUTED,
            // A field shows its hint; its label is drawn above it on the screen and only named here.
            ...(role === 'input' ? { visible: false } : {})
        });
        const hint =
            role === 'input'
                ? add({
                      type: 'text',
                      name: `${name} placeholder`,
                      value: 'Placeholder',
                      position: { x: 16, y: 30 },
                      fontSize: 16,
                      fill: MUTED
                  })
                : undefined;
        const id = newId();
        components[id] = createComponent({
            id,
            name,
            sourceOnly: true,
            shapesIds: hint ? [background, label, hint] : [background, label],
            props: [
                { id: 'label', label: 'Label', shapeId: label, key: 'text' },
                ...(hint
                    ? [
                          {
                              id: 'placeholder',
                              label: 'Placeholder',
                              shapeId: hint,
                              key: 'text'
                          }
                      ]
                    : [])
            ],
            interaction: {
                role,
                props: hint ? { label: 'label', placeholder: 'placeholder' } : { label: 'label' }
            }
        });

        return id;
    };
    /** A tappable row that shows a record's title and one more field. */
    const card = () => {
        const background = add({
            type: 'rectangle',
            name: 'Card background',
            position: { x: 0, y: 0 },
            size: { width: CONTENT_WIDTH, height: CARD_HEIGHT },
            cornerRadius: 8,
            fill: WHITE,
            stroke: LINE
        });
        const title = add({
            type: 'text',
            name: 'Card title',
            value: 'Title',
            position: { x: 16, y: 30 },
            fontSize: 16,
            fontWeight: 600,
            fill: INK
        });
        const detail = add({
            type: 'text',
            name: 'Card detail',
            value: 'Detail',
            position: { x: 16, y: 54 },
            fontSize: 14,
            fill: MUTED
        });
        const id = newId();
        components[id] = createComponent({
            id,
            name: 'Card',
            sourceOnly: true,
            shapesIds: [background, title, detail],
            props: [
                { id: 'title', label: 'Title', shapeId: title, key: 'text' },
                { id: 'detail', label: 'Detail', shapeId: detail, key: 'text' }
            ],
            interaction: { role: 'button', props: { label: 'title' } }
        });

        return id;
    };
    const entity = (
        name: string,
        fields: Omit<DataField, 'id' | 'entityId' | 'order'>[],
        records: DataValue[][]
    ) => {
        const entityId = newId();
        const fieldIds = fields.map((field, order) => {
            const id = newId();
            dataFields[id] = { ...field, id, entityId, order };

            return id;
        });
        dataEntities[entityId] = { id: entityId, name, labelFieldId: fieldIds[0] };
        records.forEach((values, order) => {
            const id = newId();
            dataRecords[id] = {
                id,
                entityId,
                order,
                values: Object.fromEntries(
                    fieldIds.map((fieldId, index) => [fieldId, values[index]])
                )
            };
        });

        return { entityId, fieldIds };
    };
    /** Repeats the card for every record and opens the tapped one on `destination`. */
    const recordList = (
        name: string,
        screenId: string,
        cardId: string,
        y: number,
        entityId: string,
        fields: { title: string; detail: string },
        sample: { title: string; detail: string },
        destination: number
    ) =>
        add({
            type: 'instance',
            name,
            componentId: cardId,
            position: { x: INSET, y },
            parentFrameId: screenId,
            overrides: sample,
            dataList: { entityId, fields, gap: DEFAULT_LIST_GAP },
            interactions: { activate: { type: 'navigate', screenId: screenIds[destination] } }
        });
    /** Shows the record opened from a list; Prototype offers Edit record for it. */
    const selectedRecord = (
        name: string,
        screenId: string,
        cardId: string,
        y: number,
        entityId: string,
        fields: { title: string; detail: string },
        sample: { title: string; detail: string }
    ) =>
        add({
            type: 'instance',
            name,
            componentId: cardId,
            position: { x: INSET, y },
            parentFrameId: screenId,
            overrides: sample,
            dataList: { entityId, fields, gap: DEFAULT_LIST_GAP, mode: 'record' },
            interaction: { role: 'none', props: {} }
        });
    const page = ({ id, name, index, viewName, width, height, gap }: StarterPage) => {
        frames[id] = {
            id,
            name,
            kind: 'screen',
            definitionOnly: true,
            position: { x: 0, y: 0 },
            size: { width, height },
            visible: true,
            locked: false
        };
        const viewId = newId();
        frames[viewId] = {
            id: viewId,
            name: viewName,
            kind: 'view',
            screenId: id,
            position: { x: index * (width + gap), y: 0 },
            size: { width, height },
            visible: true,
            locked: false
        };
    };
    const starter = {
        name: `${template.name} starter`,
        shapes,
        shapesIds,
        frames,
        components,
        dataEntities,
        dataFields,
        dataRecords,
        dataRules,
        variables
    };

    if (templateId === 'checkout') {
        const camera = buildCheckout({ newId, add, page, components });

        return { ...starter, camera };
    }

    const button = control('Button', 'button');
    const input = control('Text field', 'input');
    const screenIds = [newId(), newId(), newId(), newId()];
    const screen = (index: number, name: string, heading: string, subtitle: string) => {
        const id = screenIds[index];
        page({ id, name, index, viewName: 'Desktop', width: WIDTH, height: HEIGHT, gap: VIEW_GAP });
        add({
            type: 'rectangle',
            name: 'Page background',
            position: { x: 0, y: 0 },
            size: { width: WIDTH, height: HEIGHT },
            fill: WHITE,
            stroke: LINE,
            parentFrameId: id
        });
        text(template.name.toUpperCase(), 40, id, 12, MUTED);
        text(heading, 96, id, 28);
        text(subtitle, 132, id, 15, MUTED);
        text('Sample prototype · no data is submitted', HEIGHT - 28, id, 12, MUTED);

        return id;
    };
    const action = (screenId: string, label: string, y: number, destination: number) =>
        add({
            type: 'instance',
            name: label,
            componentId: button,
            position: { x: INSET, y },
            parentFrameId: screenId,
            overrides: { label },
            interactions: { activate: { type: 'navigate', screenId: screenIds[destination] } }
        });
    const field = (screenId: string, label: string, y: number, placeholder: string) => {
        text(label, y, screenId, 14);
        add({
            type: 'instance',
            name: label,
            componentId: input,
            position: { x: INSET, y: y + 12 },
            parentFrameId: screenId,
            overrides: { label, placeholder }
        });
    };

    if (templateId === 'list-detail') {
        const projects = entity(
            'Projects',
            [
                { name: 'Name', type: 'text', required: true },
                {
                    name: 'Status',
                    type: 'choice',
                    required: true,
                    options: ['Planned', 'In progress', 'Done']
                },
                { name: 'Summary', type: 'text', required: false }
            ],
            [
                ['Website redesign', 'In progress', 'A shared place to plan your next release.'],
                ['Mobile app launch', 'Planned', 'First version for phones, owned by Sam Lee.'],
                ['Help centre', 'Done', 'Answers to the twenty most asked questions.']
            ]
        );
        const [name, status, summary] = projects.fieldIds;
        const projectCard = card();
        const list = screen(0, 'Projects', 'Your projects', 'Choose a project to see its details.');
        recordList(
            'Open project',
            list,
            projectCard,
            184,
            projects.entityId,
            { title: name, detail: status },
            { title: 'Website redesign', detail: 'In progress' },
            1
        );
        action(list, 'See empty state', 480, 2);
        const detail = screen(1, 'Project details', 'Project overview', 'The project you opened.');
        selectedRecord(
            'Selected project',
            detail,
            projectCard,
            184,
            projects.entityId,
            { title: name, detail: summary },
            { title: 'Website redesign', detail: 'A shared place to plan your next release.' }
        );
        action(detail, 'Back to projects', 420, 0);
        const empty = screen(
            2,
            'Empty projects',
            'No projects yet',
            'Your projects will appear here once you add them.'
        );
        action(empty, 'Explore an example project', 240, 1);
    }

    if (templateId === 'forms') {
        const requests = entity(
            'Requests',
            [
                { name: 'Summary', type: 'text', required: true },
                { name: 'Email', type: 'text', required: true },
                {
                    name: 'Priority',
                    type: 'choice',
                    required: true,
                    options: ['Low', 'Normal', 'Urgent']
                },
                { name: 'Details', type: 'text', required: false }
            ],
            [
                ['Replace a laptop charger', 'alex@example.com', 'Normal', null],
                [
                    'Projector in room 4 is broken',
                    'sam@example.com',
                    'Urgent',
                    'It shows no picture since this morning.'
                ],
                ['Access to the design files', 'ada@example.com', 'Low', null]
            ]
        );
        const [summary, , priority, details] = requests.fieldIds;
        const ruleId = newId();
        dataRules[ruleId] = {
            id: ruleId,
            entityId: requests.entityId,
            when: {
                kind: 'equals',
                left: { kind: 'field', fieldId: priority },
                right: { kind: 'value', value: 'Urgent' }
            },
            check: { kind: 'isSet', operand: { kind: 'field', fieldId: details } },
            message: 'Urgent requests need details.',
            fieldId: details,
            order: 0
        };
        const requestCard = card();
        const list = screen(0, 'Requests', 'Your requests', 'Choose a request to see its details.');
        recordList(
            'Open request',
            list,
            requestCard,
            184,
            requests.entityId,
            { title: summary, detail: priority },
            { title: 'Replace a laptop charger', detail: 'Normal' },
            1
        );
        action(list, 'New request', 480, 2);
        const detail = screen(1, 'Request details', 'Request', 'The request you opened.');
        selectedRecord(
            'Selected request',
            detail,
            requestCard,
            184,
            requests.entityId,
            { title: summary, detail: priority },
            { title: 'Replace a laptop charger', detail: 'Normal' }
        );
        text('Urgent requests need details before they save.', 296, detail, 14, MUTED);
        action(detail, 'Back to requests', 420, 0);
        const form = screen(
            2,
            'New request',
            'New request',
            'Try the fields below. Nothing will be submitted.'
        );
        field(form, 'Your name', 204, 'Ada Lovelace');
        field(form, 'Email', 300, 'name@example.com');
        field(form, 'Request summary', 396, 'What do you need?');
        action(form, 'Send request', 476, 3);
        action(form, 'Back to requests', 532, 0);
        const sent = screen(
            3,
            'Request sent',
            'Request sent',
            'In a real app, it would now be in your requests.'
        );
        action(sent, 'See your requests', 240, 0);
    }

    if (templateId === 'sign-in') {
        const signIn = screen(
            0,
            'Sign in',
            'Welcome back',
            'Try an email sign-in flow. No account is required.'
        );
        field(signIn, 'Email address', 220, 'name@example.com');
        action(signIn, 'Preview email link', 328, 1);
        const email = screen(
            1,
            'Check email',
            'Check your email',
            'In a real app, this step follows an email request.'
        );
        text('Prototype only. No email has been sent.', 220, email, 16, MUTED);
        action(email, 'Continue demo', 304, 2);
        action(email, 'Back to sign in', 372, 0);
        const account = screen(
            2,
            'Account',
            'No projects yet',
            'You are viewing an example account.'
        );
        action(account, 'Back to sign in', 240, 0);
    }

    if (templateId === 'settings') {
        const settings = screen(
            0,
            'Profile settings',
            'Your profile',
            'Update the details people see about you.'
        );
        field(settings, 'Display name', 204, 'Alex Morgan');
        field(settings, 'Email address', 300, 'alex@example.com');
        action(settings, 'Preview saved state', 408, 1);
        action(settings, 'Connected accounts', 476, 2);
        const saved = screen(
            1,
            'Saved state',
            'Changes previewed',
            'This is a demo. Your account has not changed.'
        );
        action(saved, 'Back to settings', 240, 0);
        const empty = screen(
            2,
            'Connections',
            'No connected accounts',
            'Connected services would appear here.'
        );
        action(empty, 'Back to settings', 240, 0);
    }

    return {
        ...starter,
        camera: { position: { ...CAMERA.position }, scale: CAMERA.scale }
    };
}
