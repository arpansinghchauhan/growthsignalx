import { parseRobots } from '../robots';

describe('parseRobots', () => {
  it('allows everything when there are no rules or the Disallow is empty', () => {
    expect(parseRobots('', 'mybot').isAllowed('/a')).toBe(true);
    expect(parseRobots('User-agent: *\nDisallow:', 'mybot').isAllowed('/a')).toBe(true);
  });

  it('applies the * group and ignores comments', () => {
    const rules = parseRobots('# hi\nUser-agent: *\nDisallow: /private # secret', 'mybot');
    expect(rules.isAllowed('/private/x')).toBe(false);
    expect(rules.isAllowed('/public')).toBe(true);
  });

  it('prefers the group for our own bot over *', () => {
    const text = 'User-agent: *\nDisallow: /\n\nUser-agent: MyBot\nAllow: /\nDisallow: /tmp';
    const rules = parseRobots(text, 'mybot');
    expect(rules.isAllowed('/news')).toBe(true);
    expect(rules.isAllowed('/tmp/a')).toBe(false);
  });

  it('lets the longest rule win and Allow win a tie', () => {
    const rules = parseRobots(
      'User-agent: *\nDisallow: /docs\nAllow: /docs/open\nAllow: /x\nDisallow: /x',
      'b',
    );
    expect(rules.isAllowed('/docs/closed')).toBe(false);
    expect(rules.isAllowed('/docs/open/a')).toBe(true);
    expect(rules.isAllowed('/x')).toBe(true);
  });

  it('supports * and $ in patterns', () => {
    const rules = parseRobots('User-agent: *\nDisallow: /*.pdf$\nDisallow: /a*b', 'b');
    expect(rules.isAllowed('/file.pdf')).toBe(false);
    expect(rules.isAllowed('/file.pdf?x=1')).toBe(true);
    expect(rules.isAllowed('/a-anything-b')).toBe(false);
  });

  it('shares rules between stacked user-agent lines', () => {
    const rules = parseRobots('User-agent: other\nUser-agent: mybot\nDisallow: /n', 'mybot');
    expect(rules.isAllowed('/n')).toBe(false);
  });
});
