import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG } from '../../../core/config/config.module';
import type { AppConfig } from '../../../core/config/app-config';
import { AppException } from '../../../core/exceptions/app.exception';
import {
  evaluateGate,
  type GateCopy,
  type GateOptions,
  type GateResult,
} from '../gate/publish-gate';
import { loadRequiredFields, type RequiredFields } from '../gate/required-fields';
import { EditionReviewRepository } from '../repositories/edition-review.repository';

export interface EditionGate {
  editionId: string;
  slug: string;
  result: GateResult;
  /** The versions the result was read at: a write that follows it checks they have not moved. */
  recordVersion: number;
  copyVersion: number | null;
  copyStatus: string | null;
}

/** A long digit run is never shown back: it could be a phone or Aadhaar number the copy carries. */
const masked = (figure: string) => (figure.length > 9 ? '[long number]' : figure);

function safe(result: GateResult): GateResult {
  return {
    ...result,
    rules: result.rules.map((rule) =>
      Array.isArray(rule.details.unsupportedFigures)
        ? {
            ...rule,
            details: {
              ...rule.details,
              unsupportedFigures: (rule.details.unsupportedFigures as string[]).map(masked),
            },
          }
        : rule,
    ),
  };
}

/**
 * The single publish gate (Feature005 §6). Approve and publish both call `assert`; the review screen
 * calls `checkAll` to show every edition's result and can override none of them.
 */
@Injectable()
export class PublishGateService {
  private required?: RequiredFields;

  constructor(
    private readonly repository: EditionReviewRepository,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** The gate for every edition, from one read of the record. */
  async checkAll(recordId: string, options: GateOptions = {}): Promise<EditionGate[]> {
    const [record, editions, copies] = await Promise.all([
      this.repository.gateRecord(recordId),
      this.repository.listEditions(),
      this.repository.copies(recordId),
    ]);
    if (!record) throw new AppException('NOT_FOUND', 'Record not found', 404, { id: recordId });
    this.required ??= loadRequiredFields(this.config.configDir);
    return editions.map((edition) => {
      const copy = copies.find((row) => row.editionId === edition.id) ?? null;
      const result = evaluateGate(
        {
          record,
          evidence: record.evidence,
          sourceTiers: record.sources.map((row) => row.tier),
          copy: copy as GateCopy | null,
          edition,
          electionSilence: this.config.electionSilence,
          requiredFields: this.required as RequiredFields,
        },
        options,
      );
      return {
        editionId: edition.id,
        slug: edition.slug,
        result: safe(result),
        recordVersion: record.version,
        copyVersion: copy?.version ?? null,
        copyStatus: copy?.status ?? null,
      };
    });
  }

  async check(
    recordId: string,
    editionId: string,
    options: GateOptions = {},
  ): Promise<EditionGate> {
    const found = (await this.checkAll(recordId, options)).find(
      (row) => row.editionId === editionId,
    );
    if (!found) throw new AppException('NOT_FOUND', 'Edition not found', 404, { editionId });
    return found;
  }

  /** Throws `RECORD_PUBLISH_GATE_FAILED` listing each failing rule. */
  async assert(
    recordId: string,
    editionId: string,
    options: GateOptions = {},
  ): Promise<EditionGate> {
    const gate = await this.check(recordId, editionId, options);
    if (!gate.result.passed) {
      throw new AppException('RECORD_PUBLISH_GATE_FAILED', 'The publish gate failed', 422, {
        failing: gate.result.rules.filter((rule) => !rule.passed),
      });
    }
    return gate;
  }
}
