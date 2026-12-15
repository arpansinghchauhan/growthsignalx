import { SetMetadata } from '@nestjs/common';

export const SKIP_EDITION = 'skipEdition';

/** For the public routes a caller uses before it knows its edition. */
export const SkipEdition = () => SetMetadata(SKIP_EDITION, true);
