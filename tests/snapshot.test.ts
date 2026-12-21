import { describe, expect, it } from 'vitest';
import { Bodies } from '../src/physics/bodies';
import { Snapshot, TripleBufferReader, TripleBufferWriter, emptyInfo } from '../src/physics/snapshot';
import { mulberry32 } from '../src/presets/random';
import { randomBodies } from './helpers';

/** A state whose every number can be told from its serial number: n = 1 + serial % 7 bodies. */
function publish(writer: TripleBufferWriter, serial: number): void {
  const bodies = new Bodies(8);
  for (let i = 0; i <= serial % 7; i++) bodies.add(serial, serial + 0.25, -serial, serial * 2, serial + 1);
  writer.publish({ ...emptyInfo(), stepCount: serial, time: serial / 8 }, bodies);
}

function expectWhole(snapshot: Snapshot): number {
  const serial = snapshot.info.stepCount;
  expect(snapshot.info.time).toBe(serial / 8);
  expect(snapshot.n).toBe(1 + (serial % 7));
  for (let i = 0; i < snapshot.n; i++) {
    expect([snapshot.x[i], snapshot.y[i], snapshot.vx[i], snapshot.vy[i], snapshot.m[i]]).toEqual([
      serial,
      serial + 0.25,
      -serial,
      serial * 2,
      serial + 1,
    ]);
  }
  return serial;
}

describe('Snapshot', () => {
  it('carries bodies and header through its buffer bit for bit', () => {
    const bodies = randomBodies(5, 3);
    const info = { ...emptyInfo(), ack: 7, time: 1 / 3, dueAt: 1.7e12 + 0.123, rate: 60 };
    const written = new Snapshot(9);
    written.write(info, bodies);
    const read = new Snapshot(9, written.buffer).refresh();
    expect(read.info).toEqual({ ...info, n: 5 });
    expect(Array.from(read.vy.subarray(0, 5))).toEqual(Array.from(bodies.vy.subarray(0, 5)));
    expect(Array.from(read.m.subarray(0, 5))).toEqual(Array.from(bodies.m.subarray(0, 5)));
    expect(() => new Snapshot(4).write(info, bodies)).toThrow(RangeError);
  });
});

describe('triple buffer', () => {
  it('has nothing to read before the first publish, and reads each state once', () => {
    const writer = new TripleBufferWriter(8);
    const reader = new TripleBufferReader(writer.buffer, 8);
    expect(reader.receive()).toBeNull();
    publish(writer, 1);
    expect(expectWhole(reader.receive()!)).toBe(1);
    expect(reader.receive()).toBeNull();
  });

  it('gives the newest state and never touches the one being read, in any interleaving', () => {
    const writer = new TripleBufferWriter(8);
    const reader = new TripleBufferReader(writer.buffer, 8);
    const random = mulberry32(11);
    let held: Snapshot | null = null;
    let serial = 0;
    let heldSerial = 0;
    for (let k = 0; k < 5000; k++) {
      if (random() < 0.6) {
        publish(writer, ++serial);
      } else {
        const next = reader.receive();
        expect(next !== null).toBe(serial > heldSerial);
        if (next) {
          held = next;
          heldSerial = serial;
        }
      }
      if (held) {
        // Re-read from memory: what is on screen has not been written over.
        expect(expectWhole(held.refresh())).toBe(heldSerial);
      }
    }
    expect(heldSerial).toBeGreaterThan(1000);
  });
});
