import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import type { NormalizedResearchProposal } from './researchProposal.ts';

export interface ResearchProposalEvidenceState {
  version: 1;
  updatedAt: string;
  proposals: NormalizedResearchProposal[];
}

export type ResearchProposalAppendResult =
  | { ok: true; proposal: NormalizedResearchProposal; total: number }
  | { ok: false; code: 'DUPLICATE_PROPOSAL_ID' | 'INVALID_RESEARCH_ONLY_RECORD'; message: string };

const DEFAULT_FILE = path.join(DATA_DIR, 'research-proposals.json');
const MAX_STORED_PROPOSALS = 1_000;

export class ResearchProposalStore {
  private readonly filePath: string;
  private state: ResearchProposalEvidenceState;

  constructor(filePath = DEFAULT_FILE) {
    this.filePath = filePath;
    this.state = this.load();
  }

  private load(): ResearchProposalEvidenceState {
    if (!fs.existsSync(this.filePath)) {
      return { version: 1, updatedAt: new Date(0).toISOString(), proposals: [] };
    }
    const raw: unknown = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    if (
      typeof raw !== 'object' ||
      raw === null ||
      (raw as Record<string, unknown>).version !== 1 ||
      !Array.isArray((raw as Record<string, unknown>).proposals)
    ) {
      throw new Error('Research proposal evidence file is invalid; refusing to overwrite it.');
    }
    const proposals = (raw as { proposals: unknown[] }).proposals;
    if (proposals.some((item) =>
      typeof item !== 'object' || item === null ||
      (item as Record<string, unknown>).executionAllowed !== false ||
      (item as Record<string, unknown>).status !== 'RECEIVED_RESEARCH_ONLY' ||
      typeof (item as Record<string, unknown>).proposalId !== 'string'
    )) {
      throw new Error('Research proposal evidence contains a non-research-only record; refusing to load it.');
    }
    return {
      version: 1,
      updatedAt: typeof (raw as Record<string, unknown>).updatedAt === 'string'
        ? (raw as { updatedAt: string }).updatedAt
        : new Date(0).toISOString(),
      proposals: proposals as NormalizedResearchProposal[],
    };
  }

  append(proposal: NormalizedResearchProposal): ResearchProposalAppendResult {
    if (
      !proposal ||
      proposal.executionAllowed !== false ||
      proposal.status !== 'RECEIVED_RESEARCH_ONLY' ||
      typeof proposal.proposalId !== 'string' ||
      !proposal.proposalId
    ) {
      return {
        ok: false,
        code: 'INVALID_RESEARCH_ONLY_RECORD',
        message: 'Only validated research-only proposals may be stored.',
      };
    }
    if (this.state.proposals.some((item) => item.proposalId === proposal.proposalId)) {
      return {
        ok: false,
        code: 'DUPLICATE_PROPOSAL_ID',
        message: 'This proposal ID has already been received.',
      };
    }

    const next: ResearchProposalEvidenceState = {
      version: 1,
      updatedAt: new Date().toISOString(),
      proposals: [...this.state.proposals, proposal].slice(-MAX_STORED_PROPOSALS),
    };
    writeJsonAtomic(this.filePath, next);
    this.state = next;
    return { ok: true, proposal, total: next.proposals.length };
  }

  get(proposalId: string): NormalizedResearchProposal | null {
    return this.state.proposals.find((item) => item.proposalId === proposalId) ?? null;
  }

  list(limit = 100): NormalizedResearchProposal[] {
    const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(200, Math.floor(limit))) : 100;
    return this.state.proposals.slice(-safeLimit).reverse();
  }

  get count(): number {
    return this.state.proposals.length;
  }
}
