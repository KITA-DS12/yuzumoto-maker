import { describe, expect, it } from 'vitest';
import { toPixel, toRatio } from './coords';

// 画像のピクセル座標 ↔ 相対座標 (0..1) の相互変換。
// 表示サイズが変わってもマーカー位置がずれないようにするため、
// アプリ内部ではマーカーを相対座標で保持し、描画時にピクセルへ復元する。

describe('toRatio', () => {
	it('左上は (0, 0) になる', () => {
		expect(toRatio({ x: 0, y: 0 }, { width: 200, height: 100 })).toEqual({
			xRatio: 0,
			yRatio: 0
		});
	});

	it('右下は (1, 1) になる', () => {
		expect(toRatio({ x: 200, y: 100 }, { width: 200, height: 100 })).toEqual({
			xRatio: 1,
			yRatio: 1
		});
	});

	it('中央は (0.5, 0.5) になる', () => {
		expect(toRatio({ x: 100, y: 50 }, { width: 200, height: 100 })).toEqual({
			xRatio: 0.5,
			yRatio: 0.5
		});
	});

	it('画像外のピクセル座標は 0..1 にクランプされる', () => {
		expect(toRatio({ x: -10, y: 120 }, { width: 200, height: 100 })).toEqual({
			xRatio: 0,
			yRatio: 1
		});
	});

	it('width または height が 0 以下なら例外を投げる', () => {
		expect(() => toRatio({ x: 0, y: 0 }, { width: 0, height: 100 })).toThrow();
		expect(() => toRatio({ x: 0, y: 0 }, { width: 200, height: -1 })).toThrow();
	});
});

describe('toPixel', () => {
	it('(0, 0) は左上ピクセルになる', () => {
		expect(toPixel({ xRatio: 0, yRatio: 0 }, { width: 200, height: 100 })).toEqual({
			x: 0,
			y: 0
		});
	});

	it('(1, 1) は右下ピクセルになる', () => {
		expect(toPixel({ xRatio: 1, yRatio: 1 }, { width: 200, height: 100 })).toEqual({
			x: 200,
			y: 100
		});
	});

	it('(0.5, 0.5) は中央ピクセルになる', () => {
		expect(toPixel({ xRatio: 0.5, yRatio: 0.5 }, { width: 200, height: 100 })).toEqual({
			x: 100,
			y: 50
		});
	});

	it('xRatio / yRatio が範囲外でもクランプしてからピクセル化する', () => {
		expect(toPixel({ xRatio: -0.1, yRatio: 1.2 }, { width: 200, height: 100 })).toEqual({
			x: 0,
			y: 100
		});
	});
});

describe('toRatio と toPixel の相互逆変換', () => {
	it('toPixel(toRatio(p)) ≒ p になる（整数ピクセル）', () => {
		const size = { width: 300, height: 200 };
		const p = { x: 123, y: 45 };
		const back = toPixel(toRatio(p, size), size);
		expect(back.x).toBeCloseTo(p.x, 5);
		expect(back.y).toBeCloseTo(p.y, 5);
	});
});
