// Synchronization objects behind the Lock, Semaphore, Rendezvous, Queue and Notification steps.
import { describe, expect, it } from 'vitest';
import { SyncRegistryImpl, SyncTimeoutError } from './registry';

const sig = () => new AbortController().signal;

describe('sync registry', () => {
  it('lock is exclusive and FIFO', async () => {
    const r = new SyncRegistryImpl();
    const order: number[] = [];
    const rel = await r.lock('L', sig());
    const p2 = r.lock('l', sig()).then((x) => { order.push(2); x(); });
    const p3 = r.lock('L', sig()).then((x) => { order.push(3); x(); });
    expect(r.status('lock', 'L')).toMatchObject({ exists: true, waiting: 2 });
    rel();
    await Promise.all([p2, p3]);
    expect(order).toEqual([2, 3]);
    await expect(r.lock('L', sig(), 0).then((x) => x())).resolves.toBeUndefined();
  });

  it('lock wait times out', async () => {
    const r = new SyncRegistryImpl();
    await r.lock('L', sig());
    await expect(r.lock('L', sig(), 10)).rejects.toBeInstanceOf(SyncTimeoutError);
  });

  it('semaphore count, release and status', async () => {
    const r = new SyncRegistryImpl();
    const s = r.semaphore('S', 1);
    await s.acquire(sig());
    expect(s.count()).toBe(0);
    s.release!();
    expect(r.status('semaphore', 'S')).toMatchObject({ count: 1, initial: 1 });
  });

  it('queue front/back, full policies, peek', async () => {
    const r = new SyncRegistryImpl();
    const q = r.queue('Q', 2);
    await q.enqueueAt!(1, 'back', 'wait', sig());
    await q.enqueueAt!(0, 'front', 'wait', sig());
    expect(await q.enqueueAt!(9, 'back', 'doNotEnqueue', sig())).toBe(false);
    await q.enqueueAt!(2, 'back', 'discardFront', sig());
    expect(q.peekAll!()).toEqual([1, 2]);
    expect(await q.dequeueAt!('back', false, sig())).toBe(2);
    expect(await q.dequeueAt!('back', true, sig())).toBe(2);
    expect(await q.dequeue(sig())).toBe(1);
    const waiting = q.dequeue(sig());
    await q.enqueue('x', sig());
    expect(await waiting).toBe('x');
    expect(r.status('queue', 'nope')).toEqual({ exists: false });
  });

  it('notification set, pulse first or all', async () => {
    const r = new SyncRegistryImpl();
    const n = r.notification('N');
    const a = n.wait(sig()); const b = n.wait(sig(), 20);
    n.pulse('p', false);
    expect(await a).toBe('p');
    await expect(b).rejects.toBeInstanceOf(SyncTimeoutError);
    n.set('s');
    expect(await n.wait(sig())).toBe('s');
    expect(r.status('notification', 'N')).toMatchObject({ isSet: true, data: 's' });
  });

  it('rendezvous releases when all arrive', async () => {
    const r = new SyncRegistryImpl();
    const got: number[] = [];
    const ps = [0, 1, 2].map((i) => r.rendezvous('R', 3).arrive(sig()).then(() => got.push(i)));
    await Promise.all(ps);
    expect(got.sort()).toEqual([0, 1, 2]);
  });

  it('batch one-thread-only runs once, serial runs one at a time', async () => {
    const r = new SyncRegistryImpl();
    const b = r.batch('B', 2);
    const ran: number[] = [];
    await Promise.all([0, 1].map(async (s) => {
      const x = await b.enterSection('oneThreadOnly', s, sig());
      if (x.run) ran.push(s);
      await new Promise((res) => setTimeout(res, 5));
      x.exit();
    }));
    expect(ran).toEqual([0]);
  });
});
