/** Adds decimals as they read: 0.1 + 0.2 is 0.3, however many times a control is pressed. */
export function addAmount(value: number, amount: number): number {
    const sum = value + amount;

    return Number.isInteger(sum) ? sum : Number(sum.toPrecision(15));
}
