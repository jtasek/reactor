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
const CONTROL_RADIUS = 11;
/** What the starter's variables hold: its button color, text color and button corners. */
export const CHECKOUT_LOOK = { brand: LIME, text: INK, radius: CONTROL_RADIUS };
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

interface RectSpec {
    x: number;
    y: number;
    width: number;
    height: number;
    fill: string;
    radius?: number;
    stroke?: string;
}

interface TextStyle {
    size?: number;
    weight?: number;
    fill?: string;
    align?: TextAlign;
    tracking?: number;
}

interface CheckoutHelpers {
    add: CheckoutBuilder['add'];
    navigate: (parentFrameId: string, label: string, target: string, isBack?: boolean) => string;
    picture: (parentFrameId: string, x: number, y: number, size: number) => string;
}

// The same drawing helpers author component sources and ordinary page artwork.
function draw(add: CheckoutBuilder['add'], parentFrameId?: string) {
    const rect = (name: string, { x, y, width, height, fill, radius = 0, stroke }: RectSpec) =>
        add({
            type: 'rectangle',
            name,
            parentFrameId,
            position: { x, y },
            size: { width, height },
            fill,
            cornerRadius: radius,
            stroke,
            borderWidth: stroke ? 1 : 0
        });

    const text = (
        value: string,
        x: number,
        y: number,
        { size = 14, weight = 400, fill = INK, align = 'left', tracking = 0 }: TextStyle = {}
    ) =>
        add({
            type: 'text',
            name: value,
            parentFrameId,
            position: { x, y },
            value,
            fontSize: size,
            fontWeight: weight,
            fill,
            textAlign: align,
            letterSpacing: tracking
        });

    const caption = (value: string, y: number, x = CARD_LEFT) =>
        text(value, x, y, { size: 11, weight: 700, fill: MUTED, tracking: 1 });

    const card = (name: string, y: number, height: number) =>
        rect(name, { x: INSET, y, width: CONTENT, height, fill: WHITE, radius: 14, stroke: LINE });

    const divider = (y: number) =>
        rect('Divider', { x: CARD_LEFT, y, width: CARD_RIGHT - CARD_LEFT, height: 1, fill: LINE });

    const amount = (label: string, price: string, y: number, total = false) => {
        const size = total ? 17 : 14;
        const weight = total ? 700 : 400;

        text(label, CARD_LEFT, y, { size, weight, fill: total ? INK : MUTED });
        text(price, CARD_RIGHT, y, { size, weight, fill: INK, align: 'right' });
    };

    return { rect, text, caption, card, divider, amount };
}

function createBottleComponent({ newId, add, components }: CheckoutBuilder): string {
    const { rect, text } = draw(add);
    const id = newId();

    components[id] = createComponent({
        id,
        name: PRODUCT,
        sourceOnly: true,
        shapesIds: [
            rect('Studio backdrop', {
                x: 0,
                y: 0,
                width: CONTENT,
                height: CONTENT,
                fill: '#d6dacb',
                radius: 14
            }),
            add({
                type: 'ellipse',
                name: 'Ground shadow',
                position: { x: 115, y: 299 },
                size: { width: 195, height: 18 },
                fill: '#b1b8a4',
                borderWidth: 0
            }),
            rect('Carry loop', {
                x: 138,
                y: 18,
                width: 66,
                height: 66,
                fill: '#242923',
                radius: 30
            }),
            rect('Loop opening', {
                x: 146,
                y: 26,
                width: 50,
                height: 50,
                fill: '#d6dacb',
                radius: 22
            }),
            rect('Bottle neck', {
                x: 134,
                y: 55,
                width: 74,
                height: 58,
                fill: '#525d3c',
                radius: 14
            }),
            rect('Moss steel', {
                x: 120,
                y: 78,
                width: 102,
                height: 233,
                fill: '#465334',
                radius: 23
            }),
            rect('Powder coat', {
                x: 121,
                y: 78,
                width: 93,
                height: 229,
                fill: '#697651',
                radius: 22
            }),
            rect('Side light', {
                x: 127,
                y: 83,
                width: 52,
                height: 220,
                fill: '#849067',
                radius: 21
            }),
            rect('Highlight', {
                x: 135,
                y: 95,
                width: 10,
                height: 192,
                fill: '#9ca780',
                radius: 5
            }),
            rect('Cap', { x: 132, y: 47, width: 78, height: 30, fill: '#1e241e', radius: 6 }),
            rect('Cap highlight', {
                x: 135,
                y: 49,
                width: 48,
                height: 24,
                fill: '#393e38',
                radius: 4
            }),
            text('offgrid.', CENTER - INSET, 261, {
                size: 19,
                weight: 800,
                fill: WHITE,
                align: 'center',
                tracking: -0.6
            })
        ]
    });

    return id;
}

function createButtonComponent(
    { newId, add, components }: CheckoutBuilder,
    primary: boolean
): string {
    const { rect, text } = draw(add);
    const id = newId();
    const name = primary ? 'Checkout action' : 'Back link';
    const background = primary
        ? rect(name, {
              x: 0,
              y: 0,
              width: CONTENT,
              height: BUTTON_HEIGHT,
              fill: LIME,
              radius: CONTROL_RADIUS
          })
        : rect(name, { x: 0, y: 0, width: 152, height: 40, fill: PAPER });
    const label = primary
        ? text('Add to cart', 16, 30, { size: 16, weight: 700 })
        : text('Back to product', 22, 25, { size: 14, weight: 600, fill: MUTED });
    const arrow = primary
        ? text('→', CONTENT - 18, 31, { size: 21, weight: 600, fill: INK, align: 'right' })
        : text('←', 0, 25, { size: 16, weight: 600, fill: MUTED });

    components[id] = createComponent({
        id,
        name,
        sourceOnly: true,
        shapesIds: [background, label, arrow],
        props: [{ id: 'label', label: 'Label', shapeId: label, key: 'text' }],
        interaction: { role: 'button', props: { label: 'label' } }
    });

    return id;
}

function addPageChrome(
    builder: CheckoutBuilder,
    id: string,
    index: number,
    isProductPage: boolean
) {
    builder.page({
        id,
        name: PAGES[index].name,
        index,
        viewName: 'Mobile',
        width: WIDTH,
        height: HEIGHT,
        gap: GAP
    });

    const { rect, text } = draw(builder.add, id);

    rect('Page background', { x: 0, y: 0, width: WIDTH, height: HEIGHT, fill: PAPER });
    text('offgrid.', INSET, 43, { size: 30, weight: 800, fill: INK, tracking: -1 });
    text('FIELD SUPPLY CO.', RIGHT, 37, {
        size: 11,
        weight: 700,
        fill: MUTED,
        align: 'right',
        tracking: 1
    });
    rect('Header rule', { x: 0, y: 66, width: WIDTH, height: 1, fill: LINE });

    PAGES.forEach(({ step }, position) => {
        const x = INSET + position * (STEP_WIDTH + STEP_GAP);
        const current = position === index;

        rect(step, {
            x,
            y: 85,
            width: STEP_WIDTH,
            height: 28,
            fill: current ? FOREST : PAPER,
            radius: 14,
            stroke: current ? FOREST : LINE
        });
        text(step, x + STEP_WIDTH / 2, 103, {
            size: 11,
            weight: current ? 700 : 400,
            fill: current ? WHITE : MUTED,
            align: 'center'
        });
    });

    rect('Footer rule', {
        x: 0,
        y: isProductPage ? 730 : BUTTON_TOP - 16,
        width: WIDTH,
        height: 1,
        fill: LINE
    });
}

function addProductPage(
    { add, navigate, picture }: CheckoutHelpers,
    pageId: string,
    nextId: string
) {
    const detail = draw(add, pageId);

    picture(pageId, INSET, 128, CONTENT);
    detail.rect('Series badge', {
        x: 36,
        y: 140,
        width: 128,
        height: 24,
        fill: LIME,
        radius: 12
    });
    detail.text('FIELD SERIES / 01', 100, 156, {
        size: 11,
        weight: 700,
        fill: INK,
        align: 'center',
        tracking: 0.7
    });
    detail.caption('INSULATED DRINKWARE', 497, INSET);
    detail.text(`${PRODUCT}.`, INSET, 539, { size: 36, weight: 700, fill: INK, tracking: -1 });
    add({
        type: 'text',
        name: 'Product description',
        parentFrameId: pageId,
        value: 'An insulated steel bottle for early starts, long trails, and everything in between.',
        position: { x: INSET, y: 568 },
        fontSize: 14,
        lineHeight: 1.5,
        fill: MUTED,
        wrapWidth: CONTENT
    });
    detail.rect('Finish and capacity', {
        x: INSET,
        y: 608,
        width: CONTENT,
        height: 36,
        fill: SAGE,
        radius: 10
    });
    detail.rect('Moss swatch', { x: 36, y: 620, width: 12, height: 12, fill: MUTED, radius: 6 });
    detail.text('Moss', 55, 631, { size: 13, weight: 600 });
    detail.text('750 mL  /  25 oz', CARD_RIGHT, 631, {
        size: 13,
        weight: 600,
        fill: MUTED,
        align: 'right'
    });
    detail.text(PRICE, INSET, 768, { size: 24, weight: 700 });
    detail.text('In stock', RIGHT, 765, { size: 13, weight: 600, fill: MUTED, align: 'right' });
    navigate(pageId, 'Add to cart', nextId);
}

function addCartPage(
    { add, navigate, picture }: CheckoutHelpers,
    pageId: string,
    prevId: string,
    nextId: string
) {
    const basket = draw(add, pageId);

    navigate(pageId, 'Back to product', prevId, true);
    basket.caption('01 ITEM', 183, INSET);
    basket.text('Your cart.', INSET, 225, { size: 38, weight: 700, fill: INK, tracking: -1 });
    basket.text('Ready for wherever you’re headed.', INSET, 251, { fill: MUTED });
    basket.card('Cart item', 270, 114);
    picture(pageId, CARD_LEFT, 287, 80);
    basket.text(PRODUCT, 132, 312, { size: 16, weight: 700 });
    basket.text('Moss · 750 mL', 132, 335, { size: 13, fill: MUTED });
    basket.text('Qty 1', 132, 355, { size: 12, weight: 500, fill: MUTED });
    basket.text(PRICE, CARD_RIGHT, 333, { size: 15, weight: 700, align: 'right' });
    basket.card('Cart summary', 400, 150);
    basket.caption('ORDER SUMMARY', 427);
    basket.amount('Subtotal', PRICE, 456);
    basket.amount('Standard shipping', SHIPPING, 483);
    basket.divider(498);
    basket.amount('Total', TOTAL, 529, true);
    basket.rect('Delivery note', {
        x: INSET,
        y: 566,
        width: CONTENT,
        height: 44,
        fill: SAGE,
        radius: 10
    });
    basket.text('Standard delivery in 3–5 business days.', CARD_LEFT, 593, {
        size: 13,
        weight: 500
    });
    navigate(pageId, 'Continue to checkout', nextId);
}

function addCheckoutPage(
    { add, navigate }: CheckoutHelpers,
    pageId: string,
    prevId: string,
    nextId: string
) {
    const review = draw(add, pageId);

    navigate(pageId, 'Back to cart', prevId, true);
    review.caption('FINAL REVIEW', 183, INSET);
    review.text('Checkout.', INSET, 225, { size: 38, weight: 700, fill: INK, tracking: -1 });
    review.text('Review your details before placing the order.', INSET, 251, { fill: MUTED });
    review.card('Shipping address', 270, 152);
    review.caption('SHIP TO', 297);
    review.text('Sam Rivera', CARD_LEFT, 324, { size: 16, weight: 700 });
    review.text('1420 SE Alder St, Apt 4', CARD_LEFT, 349, { size: 13, fill: MUTED });
    review.text('Portland, OR 97214', CARD_LEFT, 368, { size: 13, fill: MUTED });
    review.divider(380);
    review.amount('Standard · 3–5 business days', SHIPPING, 404);
    review.card('Payment method', 438, 98);
    review.caption('PAYMENT', 465);
    review.text('Visa ending in 4242', CARD_LEFT, 492, { size: 16, weight: 700 });
    review.text('Prototype payment · no charge', CARD_LEFT, 515, { size: 13, fill: MUTED });
    review.card('Order summary', 552, 140);
    review.caption('ORDER SUMMARY', 579);
    review.amount(`${PRODUCT} × 1`, PRICE, 605);
    review.amount('Shipping', SHIPPING, 631);
    review.divider(645);
    review.amount('Total', TOTAL, 673, true);
    navigate(pageId, `Place demo order · ${TOTAL}`, nextId);
}

function addConfirmationPage(
    { add, navigate, picture }: CheckoutHelpers,
    pageId: string,
    productId: string
) {
    const done = draw(add, pageId);

    done.rect('Confirmation', {
        x: INSET,
        y: 128,
        width: CONTENT,
        height: 238,
        fill: FOREST,
        radius: 16
    });
    done.rect('Success badge', {
        x: CENTER - 31,
        y: 151,
        width: 62,
        height: 62,
        fill: LIME,
        radius: 31
    });
    done.text('✓', CENTER, 192, { size: 28, weight: 500, align: 'center' });
    done.text('ORDER OFG-1042', CENTER, 241, {
        size: 11,
        weight: 700,
        fill: LIME,
        align: 'center',
        tracking: 1
    });
    done.text('You’re all set.', CENTER, 285, {
        size: 34,
        weight: 700,
        fill: WHITE,
        align: 'center',
        tracking: -1
    });
    done.text('Your demo order is complete.', CENTER, 317, { fill: WHITE, align: 'center' });
    done.text('No payment was taken.', CENTER, 338, { fill: WHITE, align: 'center' });
    done.card('Order details', 382, 164);
    done.caption('ORDER DETAILS', 409);
    picture(pageId, CARD_LEFT, 423, 64);
    done.text(PRODUCT, 116, 451, { size: 15, weight: 700 });
    done.text('Moss · 750 mL · Qty 1', 116, 471, { size: 12, fill: MUTED });
    done.text(PRICE, CARD_RIGHT, 459, { size: 15, weight: 700, align: 'right' });
    done.divider(498);
    done.amount('Order total', TOTAL, 527, true);
    done.card('Estimated delivery', 562, 98);
    done.caption('ESTIMATED DELIVERY', 589);
    done.text('3–5 business days', CARD_LEFT, 616, { size: 16, weight: 700 });
    done.text('1420 SE Alder St, Apt 4 · Portland, OR', CARD_LEFT, 640, { size: 13, fill: MUTED });
    navigate(pageId, 'Back to product', productId);
}

export function buildCheckout(builder: CheckoutBuilder) {
    const { newId, add } = builder;
    const bottle = createBottleComponent(builder);
    const primary = createButtonComponent(builder, true);
    const back = createButtonComponent(builder, false);
    const ids = PAGES.map(() => newId());
    const [product, cart, checkout, confirmation] = ids;

    const helpers: CheckoutHelpers = {
        add,
        navigate: (parentFrameId, label, target, isBack = false) =>
            add({
                type: 'instance',
                name: label,
                componentId: isBack ? back : primary,
                position: { x: INSET, y: isBack ? BACK_LINK_TOP : BUTTON_TOP },
                parentFrameId,
                overrides: { label },
                interactions: { activate: { type: 'navigate', screenId: target } }
            }),
        picture: (parentFrameId, x, y, size) =>
            add({
                type: 'instance',
                name: PRODUCT,
                componentId: bottle,
                parentFrameId,
                position: { x, y },
                size: { width: size, height: size },
                overrides: {}
            })
    };

    ids.forEach((id, index) => addPageChrome(builder, id, index, id === product));

    addProductPage(helpers, product, cart);
    addCartPage(helpers, cart, product, checkout);
    addCheckoutPage(helpers, checkout, cart, confirmation);
    addConfirmationPage(helpers, confirmation, product);

    return { position: { x: 360, y: 80 }, scale: CAMERA_SCALE };
}
