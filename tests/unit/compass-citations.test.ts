import { describe, expect, it } from 'vitest';
import { citedSources, linkifyCitations, stripCitations } from '../../src/components/chat/compass/citations';
import { suggestFollowups } from '../../src/components/chat/compass/followups';
import type { ChatSource } from '../../src/components/chat/compass/types';

const src = (n: number, kind: ChatSource['kind'] = 'document'): ChatSource => ({
  n,
  kind,
  title: `Record ${n}`,
  kicker: 'Document',
  snippet: 'status approved',
});

describe('linkifyCitations', () => {
  it('turns known markers into cite links', () => {
    expect(linkifyCitations('Expires Mar 14 [2].', [src(2)])).toBe('Expires Mar 14[2](#cite-2).');
  });

  it('handles adjacent markers', () => {
    expect(linkifyCitations('Both lapsed [1][3].', [src(1), src(3)])).toBe('Both lapsed[1](#cite-1)[3](#cite-3).');
  });

  it('drops markers for unknown sources and tidies the gap', () => {
    expect(linkifyCitations('Current as of today [9].', [src(1)])).toBe('Current as of today.');
  });

  it('leaves real markdown links alone', () => {
    expect(linkifyCitations('See [1](https://example.com)', [src(1)])).toBe('See [1](https://example.com)');
  });
});

describe('citedSources', () => {
  it('returns cited sources once, in order of first use', () => {
    const sources = [src(1), src(2), src(3)];
    expect(citedSources('A [3]. B [1]. C [3].', sources).map((s) => s.n)).toEqual([3, 1]);
  });

  it('ignores numbers with no source', () => {
    expect(citedSources('A [7].', [src(1)])).toEqual([]);
  });
});

describe('stripCitations', () => {
  it('removes markers for speech and plain copy', () => {
    expect(stripCitations('Expired on Mar 1 [2][4], renew now [1].')).toBe('Expired on Mar 1, renew now.');
  });
});

describe('suggestFollowups', () => {
  it('offers document follow-ups after a document search', () => {
    const out = suggestFollowups({ steps: [{ id: 'a', label: 'Searching documents', status: 'ok', tool: 'query_documents' }] });
    expect(out[0]).toMatch(/expire/i);
    expect(out.length).toBeLessThanOrEqual(3);
  });

  it('names the scoped supplier', () => {
    const out = suggestFollowups({ scopedName: 'Acme Mills' });
    expect(out.some((q) => q.includes('Acme Mills'))).toBe(true);
  });

  it('never repeats the question just asked', () => {
    const out = suggestFollowups({ question: 'What needs my attention this week?' });
    expect(out).not.toContain('What needs my attention this week?');
  });
});
