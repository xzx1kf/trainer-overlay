import { describe, expect, it, vi } from 'vitest';
import { Emitter } from './emitter';

describe('Emitter', () => {
  it('delivers to every listener', () => {
    const emitter = new Emitter<number>();
    const a = vi.fn();
    const b = vi.fn();
    emitter.on(a);
    emitter.on(b);
    emitter.emit(1);
    expect(a).toHaveBeenCalledWith(1);
    expect(b).toHaveBeenCalledWith(1);
  });

  it('removes only the subscription that unsubscribes, even for the same function', () => {
    const emitter = new Emitter<number>();
    const listener = vi.fn();
    const first = emitter.on(listener);
    emitter.on(listener);
    first();
    emitter.emit(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('lets a listener unsubscribe while being notified', () => {
    const emitter = new Emitter<number>();
    const later = vi.fn();
    const unsubscribe = emitter.on(() => unsubscribe());
    emitter.on(later);
    emitter.emit(1);
    emitter.emit(2);
    expect(later).toHaveBeenCalledTimes(2);
  });

  it('clear() removes all listeners', () => {
    const emitter = new Emitter<number>();
    const listener = vi.fn();
    emitter.on(listener);
    emitter.clear();
    emitter.emit(1);
    expect(listener).not.toHaveBeenCalled();
  });
});
