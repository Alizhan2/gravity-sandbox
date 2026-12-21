import { describe, expect, it } from 'vitest';
import { Camera } from '../src/render/camera';

describe('Camera', () => {
  it('draws its centre in the middle of the viewport, with y pointing up', () => {
    const camera = new Camera();
    camera.setViewport(800, 600);
    camera.cx = 2;
    camera.cy = -1;
    camera.zoom = 100;

    expect(camera.worldToScreenX(2)).toBe(400);
    expect(camera.worldToScreenY(-1)).toBe(300);
    // One world unit to the right and up is `zoom` pixels right and up on screen.
    expect(camera.worldToScreenX(3)).toBe(500);
    expect(camera.worldToScreenY(0)).toBe(200);
  });

  it('fit() centres the origin and shows a circle of the given radius on the shorter side', () => {
    const camera = new Camera();
    camera.setViewport(1200, 800);
    camera.cx = 5;
    camera.cy = -3;
    camera.fit(2);

    expect(camera.worldToScreenX(0)).toBe(600);
    expect(camera.worldToScreenY(0)).toBe(400);
    // The circle touches the top and bottom edges and leaves room at the sides.
    expect(camera.worldToScreenY(2)).toBe(0);
    expect(camera.worldToScreenY(-2)).toBe(800);
    expect(camera.worldToScreenX(2)).toBe(1000);

    camera.setViewport(400, 900);
    camera.fit(2);
    expect(camera.worldToScreenX(-2)).toBe(0);
    expect(camera.worldToScreenX(2)).toBe(400);
  });

  it('screenToWorld inverts worldToScreen', () => {
    const camera = new Camera();
    camera.setViewport(1280, 720);
    camera.cx = 0.3;
    camera.cy = 1.7;
    camera.zoom = 37.5;

    for (const [x, y] of [[0, 0], [-4.25, 9.5], [12.125, -0.5]] as const) {
      expect(camera.screenToWorldX(camera.worldToScreenX(x))).toBeCloseTo(x, 12);
      expect(camera.screenToWorldY(camera.worldToScreenY(y))).toBeCloseTo(y, 12);
    }
  });
});
