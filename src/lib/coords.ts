export type Point = { x: number; y: number };
export type Ratio = { xRatio: number; yRatio: number };
export type Size = { width: number; height: number };

function clamp01(value: number): number {
	return Math.max(0, Math.min(1, value));
}

function assertPositiveSize(size: Size): void {
	if (size.width <= 0 || size.height <= 0) {
		throw new Error(`invalid image size: ${size.width}x${size.height}`);
	}
}

export function toRatio(point: Point, size: Size): Ratio {
	assertPositiveSize(size);
	return {
		xRatio: clamp01(point.x / size.width),
		yRatio: clamp01(point.y / size.height)
	};
}

export function toPixel(ratio: Ratio, size: Size): Point {
	assertPositiveSize(size);
	return {
		x: clamp01(ratio.xRatio) * size.width,
		y: clamp01(ratio.yRatio) * size.height
	};
}
