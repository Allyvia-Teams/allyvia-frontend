import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { LEGACY_SQUARE_COPY } from './legacySquareCopy';

describe('Square migration copy', () => {
  it('uses no em dashes', () => {
    for (const text of Object.values(LEGACY_SQUARE_COPY)) expect(text).not.toContain('—');
  });

  it('adds no em dashes to the screens this change wrote copy for', () => {
    for (const file of ['Square.tsx', 'squareEntry.ts']) {
      const added = readFileSync(resolve(__dirname, file), 'utf8');
      expect(added, file).not.toContain('—');
    }
  });
});
