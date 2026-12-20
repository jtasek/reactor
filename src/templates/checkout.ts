import type { StarterPage } from './build';
import { createComponent } from 'src/app/factories';
import type { Component, ShapeInput, TextAlign } from 'src/app/types';

const WIDTH = 390;
const HEIGHT = 844;
const GAP = 40;
const INSET = 24;
const CONTENT = WIDTH - 2 * INSET;
const RIGHT = WIDTH - INSET;
const CENTER = WIDTH / 2;
const CARD_LEFT = INSET + 16;
const CARD_RIGHT = RIGHT - 16;
const BUTTON_HEIGHT = 48;
const BUTTON_TOP = HEIGHT - BUTTON_HEIGHT - 16;
const INK = '#1b251e';
const FOREST = '#283b2c';
const MUTED = '#506052';
const PAPER = '#f8f8f2';
const WHITE = '#ffffff';
const LINE = '#d5dece';
const SAGE = '#e9eee1';
const LIME = '#dff671';
const PRODUCT_DOLLARS = 38;
const SHIPPING_DOLLARS = 5;
const dollars = (amount: number) => `$${amount.toFixed(2)}`;
const PRICE = dollars(PRODUCT_DOLLARS);
const SHIPPING = dollars(SHIPPING_DOLLARS);
const TOTAL = dollars(PRODUCT_DOLLARS + SHIPPING_DOLLARS);
const PRODUCT = 'Traverse Bottle';
const PAGES = [
    { name: 'Product detail', step: '01 Product' },
    { name: 'Cart', step: '02 Cart' },
    { name: 'Checkout', step: '03 Checkout' },
    { name: 'Order confirmation', step: '04 Done' }
];
const STEP_GAP = 6;
const STEP_WIDTH = (CONTENT - STEP_GAP * (PAGES.length - 1)) / PAGES.length;
const BACK_LINK_TOP = 122;
const CAMERA_SCALE = 0.5;

interface CheckoutBuilder {
    newId: () => string;
    add: (shape: ShapeInput & { name: string }) => string;
    page: (page: StarterPage) => void;
    components: Record<string, Component>;
}

// The same drawing helpers author component sources and ordinary page artwork.
function draw(add: CheckoutBuilder['add'], parentFrameId?: string) {
    const rect = (
        name: string,
        x: number,
        y: number,
        width: number,
        height: number,
        fill: string,
        cornerRadius = 0,
        stroke?: string
    ) =>
        add({
            type: 'rectangle',
            name,
            parentFrameId,
            position: { x, y },
            size: { width, height },
            fill,
            cornerRadius,
            stroke,
            borderWidth: stroke ? 1 : 0
        });
    const text = (
        value: string,
        x: number,
        y: number,
        fontSize = 14,
        fontWeight = 400,
        fill = INK,
        textAlign: TextAlign = 'left',
        letterSpacing = 0
    ) =>
        add({
            type: 'text',
            name: value,
            parentFrameId,
            position: { x, y },
            value,
            fontSize,
            fontWeight,
            fill,
            textAlign,
            letterSpacing
        });
    const caption = (value: string, y: number, x = CARD_LEFT) =>
        text(value, x, y, 11, 700, MUTED, 'left', 1);
    const card = (name: string, y: number, height: number) =>
        rect(name, INSET, y, CONTENT, height, WHITE, 14, LINE);
    const divider = (y: number) => rect('Divider', CARD_LEFT, y, CARD_RIGHT - CARD_LEFT, 1, LINE);
    const amount = (label: string, price: string, y: number, total = false) => {
        const size = total ? 17 : 14;
        const weight = total ? 700 : 400;
        text(label, CARD_LEFT, y, size, weight, total ? INK : MUTED);
        text(price, CARD_RIGHT, y, size, weight, INK, 'right');
    };

    return { rect, text, caption, card, divider, amount };
}

function createCheckoutComponents({ newId, add, components }: CheckoutBuilder) {
    const { rect, text } = draw(add);
    const bottle = newId();
    components[bottle] = createComponent({
        id: bottle,
        name: PRODUCT,
        sourceOnly: true,
        shapesIds: [
            rect('Studio backdrop', 0, 0, CONTENT, CONTENT, '#d6dacb', 14),
            add({
                type: 'ellipse',
                name: 'Ground shadow',
                position: { x: 115, y: 299 },
                size: { width: 195, height: 18 },
                fill: '#b1b8a4',
                borderWidth: 0
            }),
            rect('Carry loop', 138, 18, 66, 66, '#242923', 30),
            rect('Loop opening', 146, 26, 50, 50, '#d6dacb', 22),
            rect('Bottle neck', 134, 55, 74, 58, '#525d3c', 14),
            rect('Moss steel', 120, 78, 102, 233, '#465334', 23),
            rect('Powder coat', 121, 78, 93, 229, '#697651', 22),
            rect('Side light', 127, 83, 52, 220, '#849067', 21),
            rect('Highlight', 135, 95, 10, 192, '#9ca780', 5),
            rect('Cap', 132, 47, 78, 30, '#1e241e', 6),
            rect('Cap highlight', 135, 49, 48, 24, '#393e38', 4),
            text('offgrid.', CENTER - INSET, 261, 19, 800, WHITE, 'center', -0.6)
        ]
    });
    const button = (primary: boolean) => {
        const id = newId();
        const name = primary ? 'Checkout action' : 'Back link';
        const background = primary
            ? rect(name, 0, 0, CONTENT, BUTTON_HEIGHT, LIME, 11)
            : rect(name, 0, 0, 152, 40, PAPER);
        const label = primary
            ? text('Add to cart', 16, 30, 16, 700)
            : text('Back to product', 22, 25, 14, 600, MUTED);
        const arrow = primary
            ? text('→', CONTENT - 18, 31, 21, 600, INK, 'right')
            : text('←', 0, 25, 16, 600, MUTED);
        components[id] = createComponent({
            id,
            name,
            sourceOnly: true,
            shapesIds: [background, label, arrow],
            props: [{ id: 'label', label: 'Label', shapeId: label, key: 'text' }],
            interaction: { role: 'button', props: { label: 'label' } }
        });

        return id;
    };
    const primary = button(true);
    const back = button(false);

    return { bottle, primary, back };
}

export function buildCheckout(builder: CheckoutBuilder) {
    const { newId, add, page } = builder;
    const { bottle, primary, back } = createCheckoutComponents(builder);
    const ids = PAGES.map(() => newId());
    const [product, cart, checkout, confirmation] = ids;

    const navigate = (
        parentFrameId: string,
        label: string,
        target: string,
        componentId = primary
    ) =>
        add({
            type: 'instance',
            name: label,
            componentId,
            position: { x: INSET, y: componentId === primary ? BUTTON_TOP : BACK_LINK_TOP },
            parentFrameId,
            overrides: { label },
            interactions: { activate: { type: 'navigate', screenId: target } }
        });
    const picture = (parentFrameId: string, x: number, y: number, size: number) =>
        add({
            type: 'instance',
            name: PRODUCT,
            componentId: bottle,
            parentFrameId,
            position: { x, y },
            size: { width: size, height: size },
            overrides: {}
        });

    ids.forEach((id, index) => {
        page({
            id,
            name: PAGES[index].name,
            index,
            viewName: 'Mobile',
            width: WIDTH,
            height: HEIGHT,
            gap: GAP
        });
        const { rect, text } = draw(add, id);
        rect('Page background', 0, 0, WIDTH, HEIGHT, PAPER);
        text('offgrid.', INSET, 43, 30, 800, INK, 'left', -1);
        text('FIELD SUPPLY CO.', RIGHT, 37, 11, 700, MUTED, 'right', 1);
        rect('Header rule', 0, 66, WIDTH, 1, LINE);
        PAGES.forEach(({ step }, position) => {
            const x = INSET + position * (STEP_WIDTH + STEP_GAP);
            const current = position === index;
            rect(
                step,
                x,
                85,
                STEP_WIDTH,
                28,
                current ? FOREST : PAPER,
                14,
                current ? FOREST : LINE
            );
            text(
                step,
                x + STEP_WIDTH / 2,
                103,
                11,
                current ? 700 : 400,
                current ? WHITE : MUTED,
                'center'
            );
        });
        rect('Footer rule', 0, id === product ? 730 : BUTTON_TOP - 16, WIDTH, 1, LINE);
    });

    const detail = draw(add, product);
    picture(product, INSET, 128, CONTENT);
    detail.rect('Series badge', 36, 140, 128, 24, LIME, 12);
    detail.text('FIELD SERIES / 01', 100, 156, 11, 700, INK, 'center', 0.7);
    detail.caption('INSULATED DRINKWARE', 497, INSET);
    detail.text(`${PRODUCT}.`, INSET, 539, 36, 700, INK, 'left', -1);
    add({
        type: 'text',
        name: 'Product description',
        parentFrameId: product,
        value: 'An insulated steel bottle for early starts, long trails, and everything in between.',
        position: { x: INSET, y: 568 },
        fontSize: 14,
        lineHeight: 1.5,
        fill: MUTED,
        wrapWidth: CONTENT
    });
    detail.rect('Finish and capacity', INSET, 608, CONTENT, 36, SAGE, 10);
    detail.rect('Moss swatch', 36, 620, 12, 12, MUTED, 6);
    detail.text('Moss', 55, 631, 13, 600);
    detail.text('750 mL  /  25 oz', CARD_RIGHT, 631, 13, 600, MUTED, 'right');
    detail.text(PRICE, INSET, 768, 24, 700);
    detail.text('In stock', RIGHT, 765, 13, 600, MUTED, 'right');
    navigate(product, 'Add to cart', cart);

    const basket = draw(add, cart);
    navigate(cart, 'Back to product', product, back);
    basket.caption('01 ITEM', 183, INSET);
    basket.text('Your cart.', INSET, 225, 38, 700, INK, 'left', -1);
    basket.text('Ready for wherever you’re headed.', INSET, 251, 14, 400, MUTED);
    basket.card('Cart item', 270, 114);
    picture(cart, CARD_LEFT, 287, 80);
    basket.text(PRODUCT, 132, 312, 16, 700);
    basket.text('Moss · 750 mL', 132, 335, 13, 400, MUTED);
    basket.text('Qty 1', 132, 355, 12, 500, MUTED);
    basket.text(PRICE, CARD_RIGHT, 333, 15, 700, INK, 'right');
    basket.card('Cart summary', 400, 150);
    basket.caption('ORDER SUMMARY', 427);
    basket.amount('Subtotal', PRICE, 456);
    basket.amount('Standard shipping', SHIPPING, 483);
    basket.divider(498);
    basket.amount('Total', TOTAL, 529, true);
    basket.rect('Delivery note', INSET, 566, CONTENT, 44, SAGE, 10);
    basket.text('Standard delivery in 3–5 business days.', CARD_LEFT, 593, 13, 500);
    navigate(cart, 'Continue to checkout', checkout);

    const review = draw(add, checkout);
    navigate(checkout, 'Back to cart', cart, back);
    review.caption('FINAL REVIEW', 183, INSET);
    review.text('Checkout.', INSET, 225, 38, 700, INK, 'left', -1);
    review.text('Review your details before placing the order.', INSET, 251, 14, 400, MUTED);
    review.card('Shipping address', 270, 152);
    review.caption('SHIP TO', 297);
    review.text('Sam Rivera', CARD_LEFT, 324, 16, 700);
    review.text('1420 SE Alder St, Apt 4', CARD_LEFT, 349, 13, 400, MUTED);
    review.text('Portland, OR 97214', CARD_LEFT, 368, 13, 400, MUTED);
    review.divider(380);
    review.amount('Standard · 3–5 business days', SHIPPING, 404);
    review.card('Payment method', 438, 98);
    review.caption('PAYMENT', 465);
    review.text('Visa ending in 4242', CARD_LEFT, 492, 16, 700);
    review.text('Prototype payment · no charge', CARD_LEFT, 515, 13, 400, MUTED);
    review.card('Order summary', 552, 140);
    review.caption('ORDER SUMMARY', 579);
    review.amount(`${PRODUCT} × 1`, PRICE, 605);
    review.amount('Shipping', SHIPPING, 631);
    review.divider(645);
    review.amount('Total', TOTAL, 673, true);
    navigate(checkout, `Place demo order · ${TOTAL}`, confirmation);

    const done = draw(add, confirmation);
    done.rect('Confirmation', INSET, 128, CONTENT, 238, FOREST, 16);
    done.rect('Success badge', CENTER - 31, 151, 62, 62, LIME, 31);
    done.text('✓', CENTER, 192, 28, 500, INK, 'center');
    done.text('ORDER OFG-1042', CENTER, 241, 11, 700, LIME, 'center', 1);
    done.text('You’re all set.', CENTER, 285, 34, 700, WHITE, 'center', -1);
    done.text('Your demo order is complete.', CENTER, 317, 14, 400, WHITE, 'center');
    done.text('No payment was taken.', CENTER, 338, 14, 400, WHITE, 'center');
    done.card('Order details', 382, 164);
    done.caption('ORDER DETAILS', 409);
    picture(confirmation, CARD_LEFT, 423, 64);
    done.text(PRODUCT, 116, 451, 15, 700);
    done.text('Moss · 750 mL · Qty 1', 116, 471, 12, 400, MUTED);
    done.text(PRICE, CARD_RIGHT, 459, 15, 700, INK, 'right');
    done.divider(498);
    done.amount('Order total', TOTAL, 527, true);
    done.card('Estimated delivery', 562, 98);
    done.caption('ESTIMATED DELIVERY', 589);
    done.text('3–5 business days', CARD_LEFT, 616, 16, 700);
    done.text('1420 SE Alder St, Apt 4 · Portland, OR', CARD_LEFT, 640, 13, 400, MUTED);
    navigate(confirmation, 'Back to product', product);

    return { position: { x: 360, y: 80 }, scale: CAMERA_SCALE };
}
