import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isResearchAdapterAuthorized } from '../server/integrations/researchAdapterAuth.ts';

describe('research adapter authentication', () => {
  it('fails closed when the server token is missing or empty', () => {
    assert.equal(isResearchAdapterAuthorized(undefined, 'provided-secret'), false);
    assert.equal(isResearchAdapterAuthorized('', 'provided-secret'), false);
    assert.equal(isResearchAdapterAuthorized(null, 'provided-secret'), false);
  });

  it('fails closed when the request header is missing or empty', () => {
    assert.equal(isResearchAdapterAuthorized('server-secret', undefined), false);
    assert.equal(isResearchAdapterAuthorized('server-secret', ''), false);
    assert.equal(isResearchAdapterAuthorized('server-secret', null), false);
  });

  it('rejects incorrect secrets and secrets with different byte lengths', () => {
    assert.equal(isResearchAdapterAuthorized('server-secret', 'wrong-secret'), false);
    assert.equal(isResearchAdapterAuthorized('server-secret', 'short'), false);
    assert.equal(isResearchAdapterAuthorized('short', 'server-secret'), false);
  });

  it('accepts only an exact UTF-8 token match', () => {
    assert.equal(isResearchAdapterAuthorized('research-token-123', 'research-token-123'), true);
    assert.equal(isResearchAdapterAuthorized('pässphrase-安全', 'pässphrase-安全'), true);
    assert.equal(isResearchAdapterAuthorized('pässphrase-安全', 'pässphrase-安全 '), false);
  });
});
