import { createLucideIcon, Laptop, Monitor, Scaling } from 'lucide-react';
import type { DeviceSize } from 'src/app/services/deviceSizes';

// Lucide's phone and tablet look the same at menu size; these differ in shape and marking.
export const PhoneIcon = createLucideIcon('device-phone', [
    ['rect', { x: '6', y: '2', width: '12', height: '20', rx: '3', key: 'body' }],
    ['path', { d: 'M11 5.5h2', key: 'camera' }]
]);

export const TabletIcon = createLucideIcon('device-tablet', [
    ['rect', { x: '4', y: '2', width: '16', height: '20', rx: '2.5', key: 'body' }],
    ['path', { d: 'M10 18.5h4', key: 'home' }]
]);

const WideMonitorIcon = createLucideIcon('device-wide-monitor', [
    ['rect', { x: '1', y: '5', width: '22', height: '11', rx: '2', key: 'screen' }],
    ['path', { d: 'M12 16v4', key: 'stand' }],
    ['path', { d: 'M7 20h10', key: 'foot' }]
]);

/** A picture of a device; a size of no device gets a neutral one. */
export function iconOfDevice(device: DeviceSize | undefined) {
    switch (device?.kind) {
        case 'phone':
            return PhoneIcon;
        case 'tablet':
            return TabletIcon;
        case 'desktop':
            return device.id === 'laptop'
                ? Laptop
                : device.id === 'wide'
                  ? WideMonitorIcon
                  : Monitor;
        default:
            return Scaling;
    }
}
