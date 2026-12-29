import { timingSafeEqual } from 'node:crypto';

/**
 * Compares the configured research-ingest secret with the supplied header.
 * Missing values and unequal byte lengths fail closed before the constant-time
 * comparison; callers separately decide whether the feature is configured.
 */
export function isResearchAdapterAuthorized(
  expectedToken: string | undefined | null,
  suppliedToken: string | undefined | null,
): boolean {
  if (!expectedToken || !suppliedToken) return false;
  const expectedBytes = Buffer.from(expectedToken, 'utf8');
  const suppliedBytes = Buffer.from(suppliedToken, 'utf8');
  return expectedBytes.length === suppliedBytes.length
    && timingSafeEqual(expectedBytes, suppliedBytes);
}
