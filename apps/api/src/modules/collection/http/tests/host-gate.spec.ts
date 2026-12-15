import { HostGate } from '../host-gate';
import { FakeClock } from './fakes';

describe('HostGate', () => {
  it('lets the first request through and holds the next for the gap', async () => {
    const clock = new FakeClock();
    const gate = new HostGate(clock, 3_000);
    (await gate.acquire('a.gov.in'))();
    const start = clock.now();
    (await gate.acquire('a.gov.in'))();
    expect(clock.now() - start).toBe(3_000);
  });

  it('counts the gap from the end of a slow request', async () => {
    const clock = new FakeClock();
    const gate = new HostGate(clock, 3_000);
    const release = await gate.acquire('a.gov.in');
    clock.time += 10_000; // the request itself took 10 s
    release();
    const before = clock.now();
    await gate.acquire('a.gov.in');
    expect(clock.now() - before).toBe(3_000);
  });

  it('does not make a host wait for another host', async () => {
    const clock = new FakeClock();
    const gate = new HostGate(clock, 3_000);
    (await gate.acquire('a.gov.in'))();
    const before = clock.now();
    await gate.acquire('b.gov.in');
    expect(clock.now()).toBe(before);
  });

  it('serves two waiting callers one after the other', async () => {
    const clock = new FakeClock();
    const gate = new HostGate(clock, 3_000);
    const order: string[] = [];
    const call = async (name: string) => {
      const release = await gate.acquire('a.gov.in');
      order.push(`${name}@${clock.now()}`);
      release();
    };
    const start = clock.now();
    await Promise.all([call('one'), call('two'), call('three')]);
    expect(order).toEqual([`one@${start}`, `two@${start + 3_000}`, `three@${start + 6_000}`]);
  });
});
