import type { Size } from '../types';

export type DeviceKind = 'phone' | 'tablet' | 'desktop';

export interface DeviceSize {
    id: string;
    name: string;
    kind: DeviceKind;
    /** The size of the browser's page on the device, in CSS pixels, held upright. */
    size: Size;
}

/** Phones, tablets and desktops offered in Prototype settings. */
export const DEVICE_SIZES: DeviceSize[] = [
    { id: 'iphone-16e', name: 'iPhone 16e', kind: 'phone', size: { width: 390, height: 844 } },
    { id: 'iphone-17', name: 'iPhone 17', kind: 'phone', size: { width: 402, height: 874 } },
    {
        id: 'iphone-17-pro-max',
        name: 'iPhone 17 Pro Max',
        kind: 'phone',
        size: { width: 440, height: 956 }
    },
    { id: 'pixel-10', name: 'Pixel 10', kind: 'phone', size: { width: 412, height: 924 } },
    { id: 'galaxy-s25', name: 'Galaxy S25', kind: 'phone', size: { width: 360, height: 780 } },
    { id: 'ipad-mini', name: 'iPad mini', kind: 'tablet', size: { width: 744, height: 1133 } },
    { id: 'ipad-air', name: 'iPad Air', kind: 'tablet', size: { width: 820, height: 1180 } },
    { id: 'ipad-pro', name: 'iPad Pro 13″', kind: 'tablet', size: { width: 1032, height: 1376 } },
    {
        id: 'galaxy-tab-s10',
        name: 'Galaxy Tab S10',
        kind: 'tablet',
        size: { width: 800, height: 1280 }
    },
    { id: 'laptop', name: 'Laptop', kind: 'desktop', size: { width: 1280, height: 800 } },
    { id: 'desktop', name: 'Desktop', kind: 'desktop', size: { width: 1440, height: 900 } },
    { id: 'wide', name: 'Wide desktop', kind: 'desktop', size: { width: 1920, height: 1080 } }
];

/** The device of a size, upright or turned. */
export function deviceOfSize(devices: readonly DeviceSize[], size: Size | undefined) {
    // An exact match wins over a turned one: 1280 × 800 is the Laptop, not a turned tablet.
    return (
        devices.find(
            ({ size: device }) => device.width === size?.width && device.height === size.height
        ) ??
        devices.find(
            ({ size: device }) => device.width === size?.height && device.height === size.width
        )
    );
}
