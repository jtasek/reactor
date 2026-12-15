import { createTestStore } from './support/store';
import {
    readEntity,
    restoreDocuments,
    serializePersistedState
} from 'src/app/services/documentStorage';
import { measureContextualText } from 'src/app/textMeasurement';
import { imagePreserveAspectRatio, shapeGeometry, textAnchor } from 'src/app/utils';
import { projectPreview } from 'src/preview/project';
import { readPreview } from 'src/shared/previewProtocol';
import type { Frame, Image, Text } from 'src/app/types';

const SAMPLE_HASH = 'a'.repeat(64);
const SAMPLE_DATA_URL =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

describe('Frame, Text, Image visual props & Constraints', () => {
    it('validates and round-trips visual Frame, Text, Image, and Constraints fields', () => {
        const frame = readEntity('frames', {
            id: 'frame-1',
            name: 'Card',
            kind: 'frame',
            position: { x: 10, y: 20 },
            size: { width: 320, height: 200 },
            locked: false,
            visible: true,
            fill: '#ffffff',
            stroke: '#e5e7eb',
            borderWidth: 2,
            cornerRadius: 12,
            clipContent: true,
            constraints: { horizontal: 'both', vertical: 'start' }
        });

        expect(frame.fill).toBe('#ffffff');
        expect(frame.stroke).toBe('#e5e7eb');
        expect(frame.borderWidth).toBe(2);
        expect(frame.cornerRadius).toBe(12);
        expect(frame.clipContent).toBe(true);
        expect(frame.constraints).toEqual({ horizontal: 'both', vertical: 'start' });

        const text = readEntity('shapes', {
            id: 'text-1',
            type: 'text',
            name: 'Title',
            order: 'a0',
            locked: false,
            visible: true,
            position: { x: 100, y: 50 },
            value: 'Hello',
            fontSize: 20,
            fontWeight: 600,
            textAlign: 'center',
            lineHeight: 1.5,
            letterSpacing: 1.5,
            fontFamily: 'Inter, sans-serif',
            constraints: { horizontal: 'center', vertical: 'scale' }
        }) as Text;

        expect(text.textAlign).toBe('center');
        expect(text.lineHeight).toBe(1.5);
        expect(text.letterSpacing).toBe(1.5);
        expect(text.fontFamily).toBe('Inter, sans-serif');
        expect(text.constraints).toEqual({ horizontal: 'center', vertical: 'scale' });

        const image = readEntity('shapes', {
            id: 'img-1',
            type: 'image',
            name: 'Hero',
            order: 'a1',
            locked: false,
            visible: true,
            position: { x: 0, y: 0 },
            size: { width: 200, height: 120 },
            source: `asset:${SAMPLE_HASH}`,
            fit: 'cover',
            cornerRadius: 8,
            constraints: { horizontal: 'scale', vertical: 'end' }
        }) as Image;

        expect(image.fit).toBe('cover');
        expect(image.cornerRadius).toBe(8);
        expect(image.constraints).toEqual({ horizontal: 'scale', vertical: 'end' });

        const { store } = createTestStore();
        const doc = store.state.currentDocument;
        doc.frames[frame.id] = frame;
        doc.shapes[text.id] = text;
        doc.shapes[image.id] = image;
        doc.shapesIds.push(text.id, image.id);

        const serialized = serializePersistedState(store.state);
        const restored = restoreDocuments(serialized)![doc.id];

        expect(restored.frames[frame.id].fill).toBe('#ffffff');
        expect(restored.frames[frame.id].cornerRadius).toBe(12);
        expect(restored.frames[frame.id].clipContent).toBe(true);
        expect(restored.frames[frame.id].constraints).toEqual({
            horizontal: 'both',
            vertical: 'start'
        });
        expect((restored.shapes[text.id] as Text).textAlign).toBe('center');
        expect((restored.shapes[text.id] as Text).lineHeight).toBe(1.5);
        expect((restored.shapes[text.id] as Text).letterSpacing).toBe(1.5);
        expect((restored.shapes[text.id] as Text).fontFamily).toBe('Inter, sans-serif');
        expect((restored.shapes[image.id] as Image).fit).toBe('cover');
        expect((restored.shapes[image.id] as Image).cornerRadius).toBe(8);
        expect(restored.shapes[image.id].constraints).toEqual({
            horizontal: 'scale',
            vertical: 'end'
        });
    });

    it('rejects invalid visual prop and constraint values in durable storage', () => {
        const baseFrame = {
            id: 'f1',
            name: 'F',
            kind: 'frame',
            position: { x: 0, y: 0 },
            size: { width: 100, height: 100 },
            locked: false,
            visible: true
        };
        const baseText = {
            id: 't1',
            type: 'text',
            name: 'T',
            order: 'a0',
            locked: false,
            visible: true,
            position: { x: 0, y: 0 },
            value: 'Hi'
        };
        const baseImage = {
            id: 'i1',
            type: 'image',
            name: 'I',
            order: 'a0',
            locked: false,
            visible: true,
            position: { x: 0, y: 0 },
            size: { width: 50, height: 50 },
            source: 'https://example.com/a.png'
        };

        expect(() => readEntity('frames', { ...baseFrame, fill: 'red' })).toThrow();
        expect(() => readEntity('frames', { ...baseFrame, cornerRadius: -4 })).toThrow();
        expect(() =>
            readEntity('frames', {
                ...baseFrame,
                kind: 'view',
                screenId: 's1',
                constraints: { horizontal: 'start', vertical: 'start' }
            })
        ).toThrow();
        expect(() => readEntity('shapes', { ...baseText, textAlign: 'justify' })).toThrow();
        expect(() => readEntity('shapes', { ...baseText, lineHeight: 0 })).toThrow();
        expect(() => readEntity('shapes', { ...baseText, fontFamily: '   ' })).toThrow();
        expect(() =>
            readEntity('shapes', { ...baseText, fontFamily: 'Arial; background: red' })
        ).toThrow();
        expect(() => readEntity('shapes', { ...baseImage, fit: 'stretch' })).toThrow();
        expect(() => readEntity('shapes', { ...baseImage, cornerRadius: -1 })).toThrow();
        expect(() =>
            readEntity('shapes', {
                ...baseImage,
                constraints: { horizontal: 'left', vertical: 'start' }
            })
        ).toThrow();
    });

    it('copies new Text and Image fields in shapeGeometry and maps SVG helpers', () => {
        const text = readEntity('shapes', {
            id: 't1',
            type: 'text',
            name: 'T',
            order: 'a0',
            locked: false,
            visible: true,
            position: { x: 10, y: 20 },
            value: 'Copy me',
            fontSize: 16,
            textAlign: 'right',
            lineHeight: 1.4,
            letterSpacing: 2,
            fontFamily: 'Georgia, serif'
        }) as Text;
        const image = readEntity('shapes', {
            id: 'i1',
            type: 'image',
            name: 'I',
            order: 'a1',
            locked: false,
            visible: true,
            position: { x: 0, y: 0 },
            size: { width: 80, height: 80 },
            source: `asset:${SAMPLE_HASH}`,
            fit: 'fill',
            cornerRadius: 10
        }) as Image;

        expect(shapeGeometry(text)).toMatchObject({
            textAlign: 'right',
            lineHeight: 1.4,
            letterSpacing: 2,
            fontFamily: 'Georgia, serif'
        });
        expect(shapeGeometry(image)).toMatchObject({
            fit: 'fill',
            cornerRadius: 10
        });
        expect(imagePreserveAspectRatio('cover')).toBe('xMidYMid slice');
        expect(imagePreserveAspectRatio('fill')).toBe('none');
        expect(imagePreserveAspectRatio('contain')).toBe('xMidYMid meet');
        expect(imagePreserveAspectRatio(undefined)).toBe('xMidYMid meet');
        expect(textAnchor('center')).toBe('middle');
        expect(textAnchor('right')).toBe('end');
        expect(textAnchor('left')).toBe('start');
    });

    it('accounts for lineHeight, letterSpacing, and textAlign in measureContextualText', () => {
        const base = measureContextualText({
            value: 'Hello',
            fontSize: 20,
            position: { x: 100, y: 50 }
        });
        const loose = measureContextualText({
            value: 'Hello',
            fontSize: 20,
            lineHeight: 2,
            letterSpacing: 4,
            position: { x: 100, y: 50 }
        });
        const centered = measureContextualText({
            value: 'Hello',
            fontSize: 20,
            textAlign: 'center',
            position: { x: 100, y: 50 }
        });
        const rightAligned = measureContextualText({
            value: 'Hello',
            fontSize: 20,
            textAlign: 'right',
            position: { x: 100, y: 50 }
        });

        expect(loose.textLayout.lineHeight).toBe(40);
        expect(loose.bounds.width).toBeGreaterThan(base.bounds.width);
        expect(centered.bounds.topLeft.x).toBeCloseTo(100 - centered.bounds.width / 2, 1);
        expect(rightAligned.bounds.topLeft.x).toBeCloseTo(100 - rightAligned.bounds.width, 1);
    });

    it('updates and clears visual Frame/Shape fields and constraints via applyOperations', () => {
        const { store } = createTestStore();
        const docId = store.state.currentDocumentId;

        const addResult = store.actions.applyOperations({
            documentId: docId,
            by: { kind: 'person' },
            operations: [
                {
                    op: 'addFrame',
                    key: 'f1',
                    frame: {
                        name: 'Panel',
                        kind: 'frame',
                        position: { x: 0, y: 0 },
                        size: { width: 300, height: 200 },
                        locked: false,
                        visible: true,
                        fill: '#f8fafc',
                        cornerRadius: 16
                    }
                },
                {
                    op: 'addShape',
                    key: 't1',
                    shape: {
                        type: 'text',
                        position: { x: 20, y: 40 },
                        value: 'Heading',
                        fontSize: 24,
                        textAlign: 'center',
                        lineHeight: 1.3,
                        letterSpacing: 0.5,
                        fontFamily: 'Inter, sans-serif',
                        constraints: { horizontal: 'center', vertical: 'start' }
                    }
                }
            ]
        });

        expect(addResult.applied).toBe(true);
        if (!addResult.applied) return;

        const frameId = addResult.ids.f1;
        const textId = addResult.ids.t1;

        const updateResult = store.actions.applyOperations({
            documentId: docId,
            by: { kind: 'person' },
            operations: [
                {
                    op: 'updateFrame',
                    frame: frameId,
                    changes: {
                        stroke: '#0f172a',
                        borderWidth: 2,
                        clipContent: true,
                        constraints: { horizontal: 'both', vertical: 'both' }
                    }
                },
                {
                    op: 'updateShape',
                    shape: textId,
                    changes: {
                        textAlign: 'right',
                        letterSpacing: 2,
                        constraints: null
                    }
                }
            ]
        });

        expect(updateResult.applied).toBe(true);
        const frame = store.state.currentDocument.frames[frameId] as Frame;
        const text = store.state.currentDocument.shapes[textId] as Text;
        expect(frame.stroke).toBe('#0f172a');
        expect(frame.borderWidth).toBe(2);
        expect(frame.clipContent).toBe(true);
        expect(frame.constraints).toEqual({ horizontal: 'both', vertical: 'both' });
        expect(text.textAlign).toBe('right');
        expect(text.letterSpacing).toBe(2);
        expect(text.constraints).toBeUndefined();

        const clearResult = store.actions.applyOperations({
            documentId: docId,
            by: { kind: 'person' },
            operations: [
                {
                    op: 'updateFrame',
                    frame: frameId,
                    changes: {
                        fill: null,
                        stroke: null,
                        cornerRadius: null,
                        clipContent: null,
                        constraints: null
                    }
                }
            ]
        });

        expect(clearResult.applied).toBe(true);
        const cleared = store.state.currentDocument.frames[frameId];
        expect(cleared.fill).toBeUndefined();
        expect(cleared.stroke).toBeUndefined();
        expect(cleared.cornerRadius).toBeUndefined();
        expect(cleared.clipContent).toBeUndefined();
        expect(cleared.constraints).toBeUndefined();
    });

    it('projects styled Frames, Text, and Images through projectPreview and readPreview', () => {
        const { store } = createTestStore();
        const doc = store.state.currentDocument;
        const screen: Frame = readEntity('frames', {
            id: 'screen-1',
            name: 'Home',
            kind: 'screen',
            position: { x: 0, y: 0 },
            size: { width: 400, height: 600 },
            locked: false,
            visible: true,
            fill: '#fafafa',
            stroke: '#cccccc',
            borderWidth: 1,
            cornerRadius: 12
        });
        const text = readEntity('shapes', {
            id: 'text-1',
            type: 'text',
            name: 'Title',
            order: 'a0',
            parentFrameId: screen.id,
            locked: false,
            visible: true,
            position: { x: 200, y: 60 },
            value: 'Welcome',
            fontSize: 28,
            textAlign: 'center',
            letterSpacing: 1.2,
            fontFamily: 'Inter, sans-serif',
            fill: '#111111'
        });
        const image = readEntity('shapes', {
            id: 'img-1',
            type: 'image',
            name: 'Banner',
            order: 'a1',
            parentFrameId: screen.id,
            locked: false,
            visible: true,
            position: { x: 20, y: 100 },
            size: { width: 360, height: 180 },
            source: `asset:${SAMPLE_HASH}`,
            fit: 'cover'
        });

        const hiddenParent: Frame = readEntity('frames', {
            id: 'hidden-parent',
            name: 'Hidden',
            kind: 'frame',
            parentFrameId: screen.id,
            position: { x: 0, y: 0 },
            size: { width: 100, height: 100 },
            locked: false,
            visible: false
        });
        const hiddenChild: Frame = readEntity('frames', {
            id: 'hidden-child',
            name: 'Child',
            kind: 'frame',
            parentFrameId: hiddenParent.id,
            position: { x: 10, y: 10 },
            size: { width: 80, height: 80 },
            locked: false,
            visible: true,
            fill: '#ff0000'
        });

        doc.frames[screen.id] = screen;
        doc.frames[hiddenParent.id] = hiddenParent;
        doc.frames[hiddenChild.id] = hiddenChild;
        doc.shapes[text.id] = { ...text, selected: false };
        doc.shapes[image.id] = { ...image, selected: false };
        doc.shapesIds.push(text.id, image.id);

        const drawing = projectPreview(doc, {});
        const validated = readPreview({
            ...drawing,
            images: { [SAMPLE_HASH]: SAMPLE_DATA_URL }
        });

        const nodes = validated.screens[0].nodes;
        expect(nodes.some((node) => node.key.includes('hidden-child'))).toBe(false);
        expect(nodes[0]).toMatchObject({
            tag: 'rect',
            attrs: {
                fill: '#fafafa',
                stroke: '#cccccc',
                'stroke-width': 1,
                rx: 12
            }
        });
        expect(nodes[1].children?.[0].attrs).toMatchObject({
            'font-family': 'Inter, sans-serif',
            'letter-spacing': 1.2,
            'text-anchor': 'middle'
        });
        expect(nodes[2].children?.[0].attrs).toMatchObject({
            preserveAspectRatio: 'xMidYMid slice'
        });
    });
});
