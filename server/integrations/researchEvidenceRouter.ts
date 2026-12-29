import { Router, type Request, type Response } from 'express';
import { isResearchAdapterAuthorized } from './researchAdapterAuth.ts';
import { validateResearchProposal } from './researchProposal.ts';
import type { ResearchProposalStore } from './researchProposalStore.ts';
import type { ResearchReplayStore } from './researchReplayStore.ts';

export interface ResearchEvidenceRouterOptions {
  proposalStore: ResearchProposalStore;
  replayStore: ResearchReplayStore;
  getExpectedToken: () => string | undefined;
}

export function createResearchEvidenceRouter(options: ResearchEvidenceRouterOptions) {
  const router = Router();
  const authorize = (req: Request, res: Response): boolean => {
    const expected = options.getExpectedToken();
    if (!expected) {
      res.status(503).json({ ok: false, code: 'RESEARCH_INGEST_DISABLED', executionAllowed: false });
      return false;
    }
    if (!isResearchAdapterAuthorized(expected, req.get('x-research-ingest-token'))) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', executionAllowed: false });
      return false;
    }
    return true;
  };

  router.get('/api/vibe/research-proposals', (req, res) => {
    if (!authorize(req, res)) return;
    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 100;
    res.json({
      ok: true, count: options.proposalStore.count,
      proposals: options.proposalStore.list(rawLimit), executionAllowed: false,
    });
  });

  router.get('/api/vibe/research-replays', (req, res) => {
    if (!authorize(req, res)) return;
    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    res.json({
      ok: true, count: options.replayStore.count,
      replays: options.replayStore.list(rawLimit), executionAllowed: false,
    });
  });

  router.post('/api/vibe/research-proposals', (req, res) => {
    if (!authorize(req, res)) return;
    const validation = validateResearchProposal(req.body, { now: Date.now() });
    if (!validation.ok) {
      res.status(400).json({
        ok: false, code: validation.code, error: validation.message, executionAllowed: false,
      });
      return;
    }
    const appended = options.proposalStore.append(validation.proposal);
    if (!appended.ok) {
      res.status(409).json({
        ok: false, code: appended.code, error: appended.message, executionAllowed: false,
      });
      return;
    }
    res.status(201).json({
      ok: true, proposal: appended.proposal, total: appended.total, executionAllowed: false,
    });
  });

  return router;
}
