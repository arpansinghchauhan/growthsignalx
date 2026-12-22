import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';

/** A plain entry is one field; an entry that is itself a list means "any one of these". */
const entry = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);
const schema = z.record(z.string(), z.array(entry).min(1));

export type RequiredField = string | string[];
export type RequiredFields = Record<string, RequiredField[]>;

/** Reads `config/shared/required-fields.yaml`; a bad shape fails the load and names the file. */
export function loadRequiredFields(configDir: string): RequiredFields {
  const path = join(configDir, 'shared', 'required-fields.yaml');
  const parsed = schema.safeParse(parse(readFileSync(path, 'utf8')));
  if (!parsed.success) {
    throw new Error(
      `Invalid config file ${path}: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
    );
  }
  if (!parsed.data.default)
    throw new Error(`Invalid config file ${path}: a "default" entry is required`);
  return parsed.data;
}

/** The fields a content type must have verified; types the file does not name use `default`. */
export function requiredFor(fields: RequiredFields, contentType: string): RequiredField[] {
  return fields[contentType] ?? (fields.default as RequiredField[]);
}
