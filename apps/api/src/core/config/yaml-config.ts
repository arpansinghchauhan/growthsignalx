import { existsSync, readFileSync } from 'node:fs';
import { ClassConstructor, plainToInstance } from 'class-transformer';
import { validateSync, ValidationError } from 'class-validator';
import { parse } from 'yaml';

function problemsOf(errors: ValidationError[], prefix = ''): string[] {
  return errors.flatMap((error) => [
    ...Object.values(error.constraints ?? {}).map((message) => `${prefix}${message}`),
    ...problemsOf(error.children ?? [], `${prefix}${error.property}.`),
  ]);
}

/**
 * Reads one YAML file under `config/` into a validated class. Unknown keys are refused, so a typo
 * fails the boot instead of being ignored. Every error names the file.
 */
export function readYamlConfig<T extends object>(path: string, type: ClassConstructor<T>): T {
  if (!existsSync(path)) throw new Error(`Missing config file ${path}`);
  let content: unknown;
  try {
    content = parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid config file ${path}: ${(error as Error).message}`, { cause: error });
  }
  if (typeof content !== 'object' || content === null || Array.isArray(content)) {
    throw new Error(`Invalid config file ${path}: expected a map of settings`);
  }
  const config = plainToInstance(type, content);
  const problems = problemsOf(
    validateSync(config, { whitelist: true, forbidNonWhitelisted: true }),
  );
  if (problems.length > 0) {
    throw new Error(`Invalid config file ${path}: ${problems.join('; ')}`);
  }
  return config;
}
