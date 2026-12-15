import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IsInt, IsString } from 'class-validator';
import { readYamlConfig } from './yaml-config';

class Sample {
  @IsString()
  name!: string;

  @IsInt()
  count!: number;
}

describe('readYamlConfig', () => {
  let dir: string;
  beforeAll(() => (dir = mkdtempSync(join(tmpdir(), 'gsx-yaml-'))));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const read = (content: string) => {
    const file = join(dir, 'sample.yaml');
    writeFileSync(file, content);
    return () => readYamlConfig(file, Sample);
  };

  it('returns a valid file as the class', () => {
    expect(read('name: a\ncount: 2')()).toEqual({ name: 'a', count: 2 });
  });

  it('names a missing file', () => {
    expect(() => readYamlConfig(join(dir, 'none.yaml'), Sample)).toThrow(/Missing config.*none/);
  });

  it.each([
    ['broken YAML', 'name: [', 'sample.yaml'],
    ['a list', '- a', 'expected a map'],
    ['an empty file', '', 'expected a map'],
    ['a wrong type', 'name: a\ncount: two', 'count'],
    ['an unknown key', 'name: a\ncount: 1\ncoutn: 2', 'coutn'],
  ])('rejects %s and names the file', (_case, content, problem) => {
    expect(read(content)).toThrow(problem);
    expect(read(content)).toThrow('sample.yaml');
  });
});
